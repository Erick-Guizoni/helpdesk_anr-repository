// Tela 11 — Consulta de chamados (gestor e administrador).
//
// O administrador consulta tudo. O gestor consulta as tarefas que têm pelo
// menos um destino no SEU setor. Os filtros chegam pela query string;
// ?formato=csv devolve um arquivo para abrir no Excel.

const express = require('express');
const pool = require('../db');
const { carregarUsuario, exigirGestao, PERFIL } = require('../middleware/auth');

const router = express.Router();
// Administrador, gestor e perfis que enxergam todos os setores (GESTORES GERAL).
router.use(carregarUsuario, exigirGestao);

const FUSO = /^[A-Za-z]+(\/[A-Za-z_+-]+)+$/.test(process.env.FUSO_HORARIO || '')
  ? process.env.FUSO_HORARIO
  : 'America/Sao_Paulo';

const POR_PAGINA = 50;
const LIMITE_CSV = 10000;
const STATUS = new Set(['PENDENTE', 'EM_ANDAMENTO', 'CONCLUIDA', 'CANCELADA']);
const PRIORIDADES = new Set(['NORMAL', 'URGENTE']);
const SITUACOES = new Set(['atrasadas', 'urgente_excedida']);

// Ordenação pelo cabeçalho da tabela (?ordem=coluna&direcao=asc|desc).
// Os nomes à direita são colunas do SELECT (ver COLUNAS); só estes valem.
const ORDENS = {
  numero: 'id', titulo: 'titulo', filial: 'empresa', setor: 'setores',
  responsaveis: 'responsaveis', situacao: 'status', criada: 'criado_em',
  vencimento: 'vencimento', resolucao: 'minutos_resolucao', conclusao: 'concluido_em'
};

function ordenacao(query) {
  const coluna = ORDENS[query.ordem];
  const direcao = query.direcao === 'desc' ? 'DESC' : 'ASC';
  return coluna
    ? `ORDER BY ${coluna} ${direcao} NULLS LAST, criado_em DESC, id DESC`
    : 'ORDER BY criado_em DESC, id DESC';
}

function id(valor) {
  const numero = Number(valor);
  return Number.isSafeInteger(numero) && numero > 0 ? numero : null;
}

function dia(valor) {
  return typeof valor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(valor) ? valor : null;
}

// Monta o WHERE a partir dos filtros. Todos os valores vão como parâmetros.
function montarFiltros(query, usuario) {
  // Tarefas modelo não entram na consulta (não são chamados).
  const condicoes = ['NOT t.eh_modelo'];
  const params = [];
  const p = (valor) => { params.push(valor); return `$${params.length}`; };

  if (usuario.perfil_id === PERFIL.GESTOR && !usuario.ve_todos_setores) {
    condicoes.push(`EXISTS (SELECT 1 FROM help001.tarefa_destinos td
                             WHERE td.tarefa_id = t.id AND td.setor_id = ${p(usuario.setor_id)})`);
  }

  const de = dia(query.de);
  const ate = dia(query.ate);
  if (de) condicoes.push(`(t.criado_em AT TIME ZONE '${FUSO}')::date >= ${p(de)}::date`);
  if (ate) condicoes.push(`(t.criado_em AT TIME ZONE '${FUSO}')::date <= ${p(ate)}::date`);

  if (id(query.empresa_id)) condicoes.push(`t.empresa_origem_id = ${p(id(query.empresa_id))}`);

  if (id(query.setor_id)) {
    condicoes.push(`EXISTS (SELECT 1 FROM help001.tarefa_destinos td
                             WHERE td.tarefa_id = t.id AND td.setor_id = ${p(id(query.setor_id))})`);
  }

  if (id(query.responsavel_id)) {
    condicoes.push(`EXISTS (SELECT 1 FROM help001.tarefa_destinos td
                              JOIN help001.tarefa_atribuicoes ta ON ta.destino_id = td.id
                             WHERE td.tarefa_id = t.id
                               AND ta.usuario_id = ${p(id(query.responsavel_id))}
                               AND ta.status <> 'CANCELADA')`);
  }

  if (id(query.criador_id)) condicoes.push(`t.criador_id = ${p(id(query.criador_id))}`);
  if (STATUS.has(query.status)) condicoes.push(`t.status = ${p(query.status)}`);
  if (PRIORIDADES.has(query.prioridade)) condicoes.push(`t.prioridade = ${p(query.prioridade)}`);

  if (query.situacao === 'atrasadas') {
    condicoes.push(`t.status IN ('PENDENTE', 'EM_ANDAMENTO') AND t.vencimento < current_date`);
  }
  if (query.situacao === 'urgente_excedida') {
    condicoes.push(`EXISTS (SELECT 1 FROM help001.tarefa_destinos td
                              JOIN help001.tarefa_atribuicoes ta ON ta.destino_id = td.id
                             WHERE td.tarefa_id = t.id
                               AND ta.prazo_urgente_excedido_em IS NOT NULL)`);
  }

  const texto = typeof query.texto === 'string' ? query.texto.trim().slice(0, 100) : '';
  if (texto) {
    const numero = id(texto.replace(/^#/, ''));
    const termo = p(texto.replace(/[\\%_]/g, '\\$&'));
    condicoes.push(numero
      ? `(t.id = ${p(numero)} OR t.titulo ILIKE '%' || ${termo} || '%')`
      : `(t.titulo ILIKE '%' || ${termo} || '%')`);
  }

  return {
    where: condicoes.length ? `WHERE ${condicoes.join('\n  AND ')}` : '',
    params
  };
}

const COLUNAS = `
  t.id, t.titulo, t.prioridade, t.status, t.criado_em, t.concluido_em,
  to_char(t.vencimento, 'YYYY-MM-DD') AS vencimento,
  empresa.nome AS empresa,
  criador.nome AS autor,
  (SELECT string_agg(DISTINCT s.nome, ', ')
     FROM help001.tarefa_destinos td
     JOIN help001.setores s ON s.id = td.setor_id
    WHERE td.tarefa_id = t.id) AS setores,
  (SELECT string_agg(DISTINCT u.nome, ', ')
     FROM help001.tarefa_destinos td
     JOIN help001.tarefa_atribuicoes ta ON ta.destino_id = td.id
     JOIN help001.usuarios u ON u.id = ta.usuario_id
    WHERE td.tarefa_id = t.id
      AND ta.status NOT IN ('CANCELADA', 'ENCAMINHADA')) AS responsaveis,
  round(EXTRACT(EPOCH FROM t.concluido_em - t.criado_em) / 60)::int AS minutos_resolucao,
  (t.status IN ('PENDENTE', 'EM_ANDAMENTO') AND t.vencimento < current_date) AS atrasada,
  EXISTS (SELECT 1 FROM help001.tarefa_destinos td
            JOIN help001.tarefa_atribuicoes ta ON ta.destino_id = td.id
           WHERE td.tarefa_id = t.id
             AND ta.prazo_urgente_excedido_em IS NOT NULL) AS urgente_excedida`;

const JUNCOES = `
  FROM help001.tarefas t
  JOIN help001.empresas empresa ON empresa.id = t.empresa_origem_id
  JOIN help001.usuarios criador ON criador.id = t.criador_id`;

// GET /api/consulta/filtros — opções dos selects, já limitadas ao que o gestor pode ver.
router.get('/filtros', async (req, res, next) => {
  try {
    const u = req.usuarioAtual;
    const gestor = u.perfil_id === PERFIL.GESTOR && !u.ve_todos_setores;

    const [empresas, setores, usuarios, autores] = await Promise.all([
      pool.query('SELECT id, nome FROM help001.empresas ORDER BY nome'),
      pool.query(
        `SELECT id, nome FROM help001.setores
          WHERE ativo = true AND ($1::int IS NULL OR id = $1)
          ORDER BY nome`,
        [gestor ? u.setor_id : null]
      ),
      pool.query(
        `SELECT u.id, u.nome, s.nome AS setor
           FROM help001.usuarios u
           JOIN help001.setores s ON s.id = u.setor_id
          WHERE ($1::int IS NULL OR u.setor_id = $1)
          ORDER BY u.nome`,
        [gestor ? u.setor_id : null]
      ),
      // Autor (quem emitiu): qualquer pessoa pode abrir tarefa para o setor.
      pool.query('SELECT id, nome FROM help001.usuarios ORDER BY nome')
    ]);

    res.json({
      empresas: empresas.rows,
      setores: setores.rows,
      usuarios: usuarios.rows,
      autores: autores.rows,
      escopo: gestor ? 'setor' : 'tudo'
    });
  } catch (erro) {
    next(erro);
  }
});

function csv(linhas) {
  const cabecalho = [
    'Número', 'Título', 'Prioridade', 'Status', 'Filial', 'Autor', 'Setores',
    'Responsáveis', 'Criada em', 'Vencimento', 'Concluída em', 'Tempo de resolução (min)',
    'Atrasada', 'Urgência fora do prazo'
  ];

  const data = (valor) => valor
    ? new Date(valor).toLocaleString('pt-BR', { timeZone: FUSO })
    : '';

  // Ponto e vírgula como separador: é o que o Excel em português espera.
  // Texto que começa com = + - @ vira fórmula no Excel (injeção de fórmula):
  // ganha um apóstrofo na frente para ficar só texto.
  const celula = (valor) => {
    let textoCelula = String(valor ?? '');
    if (typeof valor === 'string' && /^[=+\-@\t\r]/.test(textoCelula)) textoCelula = `'${textoCelula}`;
    return /[";\n\r]/.test(textoCelula) ? `"${textoCelula.replace(/"/g, '""')}"` : textoCelula;
  };

  const corpo = linhas.map((l) => [
    l.id, l.titulo, l.prioridade, l.status, l.empresa, l.autor, l.setores,
    l.responsaveis, data(l.criado_em),
    l.vencimento ? l.vencimento.split('-').reverse().join('/') : '',
    data(l.concluido_em), l.minutos_resolucao ?? '',
    l.atrasada ? 'Sim' : 'Não', l.urgente_excedida ? 'Sim' : 'Não'
  ].map(celula).join(';'));

  // BOM no início para o Excel reconhecer UTF-8 (acentos).
  return '﻿' + [cabecalho.join(';'), ...corpo].join('\r\n');
}

// GET /api/consulta/painel?(mesmos filtros)
// Dados dos gráficos do painel (estilo Power BI): evolução de criadas x
// concluídas, situação, setores e responsáveis. Mesmo escopo e filtros da lista.
router.get('/painel', async (req, res, next) => {
  try {
    const { where, params } = montarFiltros(req.query, req.usuarioAtual);
    const filtradas = `SELECT t.id, t.titulo, t.status, t.criado_em, t.concluido_em, t.vencimento, t.criador_id ${JUNCOES} ${where}`;

    // Período do gráfico de evolução: o filtro De/Até (ou últimos 30 dias).
    // Mais de 62 dias: agrupa por semana.
    const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: FUSO });
    const de = dia(req.query.de) ?? null;
    const ate = dia(req.query.ate) ?? hoje;
    const inicio = de ?? new Date(Date.parse(ate) - 29 * 864e5).toISOString().slice(0, 10);
    const dias = Math.round((Date.parse(ate) - Date.parse(inicio)) / 864e5) + 1;
    if (!(dias > 0) || dias > 800) return res.status(400).json({ erro: 'Período inválido (máximo de 800 dias).' });
    const passo = dias > 62 ? 'week' : 'day';
    const n = params.length;

    const [evolucao, situacao, setores, responsaveis, resposta, prazoSetores, prazoPessoas, replanejadas] = await Promise.all([
      pool.query(
        `WITH f AS (${filtradas}),
         dias AS (
           SELECT date_trunc('${passo}', d)::date AS dia
             FROM generate_series($${n + 1}::date, $${n + 2}::date, interval '1 day') d
            GROUP BY 1)
         SELECT to_char(dias.dia, 'YYYY-MM-DD') AS dia,
                (SELECT COUNT(*) FROM f WHERE date_trunc('${passo}', (f.criado_em AT TIME ZONE '${FUSO}'))::date = dias.dia)::int AS criadas,
                (SELECT COUNT(*) FROM f WHERE f.status = 'CONCLUIDA'
                    AND date_trunc('${passo}', (f.concluido_em AT TIME ZONE '${FUSO}'))::date = dias.dia)::int AS concluidas
           FROM dias ORDER BY dias.dia`,
        [...params, inicio, ate]
      ),
      pool.query(
        `SELECT t.status, COUNT(*)::int AS total ${JUNCOES} ${where} GROUP BY t.status`,
        params
      ),
      pool.query(
        `WITH f AS (${filtradas})
         SELECT s.id, s.nome,
                COUNT(DISTINCT f.id)::int AS total,
                COUNT(DISTINCT f.id) FILTER (WHERE f.status IN ('PENDENTE', 'EM_ANDAMENTO'))::int AS em_aberto
           FROM f
           JOIN help001.tarefa_destinos td ON td.tarefa_id = f.id
           JOIN help001.setores s ON s.id = td.setor_id
          GROUP BY s.id, s.nome
          ORDER BY total DESC, s.nome LIMIT 8`,
        params
      ),
      pool.query(
        `WITH f AS (${filtradas})
         SELECT u.id, u.nome,
                COUNT(DISTINCT f.id) FILTER (WHERE ta.status IN ('PENDENTE', 'EM_ANDAMENTO'))::int AS em_aberto,
                COUNT(DISTINCT f.id) FILTER (WHERE ta.status = 'CONCLUIDA')::int AS concluidas
           FROM f
           JOIN help001.tarefa_destinos td ON td.tarefa_id = f.id
           JOIN help001.tarefa_atribuicoes ta ON ta.destino_id = td.id
           JOIN help001.usuarios u ON u.id = ta.usuario_id
          WHERE ta.status IN ('PENDENTE', 'EM_ANDAMENTO', 'CONCLUIDA')
          GROUP BY u.id, u.nome
          ORDER BY (COUNT(DISTINCT f.id) FILTER (WHERE ta.status IN ('PENDENTE', 'EM_ANDAMENTO', 'CONCLUIDA'))) DESC, u.nome
          LIMIT 10`,
        params
      ),
      // 1ª resposta: primeira mensagem ou ação (no histórico) de alguém que
      // não é quem criou. Só abrir a tarefa não conta. Tarefas que o criador
      // passou só para si mesmo ficam de fora.
      pool.query(
        `WITH f AS (${filtradas}),
         r AS (
           SELECT f.id, f.criado_em,
                  LEAST(
                    (SELECT min(m.criado_em) FROM help001.tarefa_mensagens m
                      WHERE m.tarefa_id = f.id AND m.autor_id <> f.criador_id),
                    (SELECT min(h.criado_em) FROM help001.tarefa_historico h
                      WHERE h.tarefa_id = f.id AND h.autor_id IS NOT NULL AND h.autor_id <> f.criador_id
                        AND h.acao NOT IN ('ATRIBUICAO_ABERTA', 'ALERTA_GESTOR', 'PRAZO_URGENTE_EXCEDIDO'))
                  ) AS resposta
             FROM f
            WHERE f.status <> 'CANCELADA'
              AND EXISTS (SELECT 1 FROM help001.tarefa_destinos td
                            JOIN help001.tarefa_atribuicoes ta ON ta.destino_id = td.id
                           WHERE td.tarefa_id = f.id AND ta.usuario_id <> f.criador_id))
         SELECT round(percentile_cont(0.5) WITHIN GROUP (
                  ORDER BY EXTRACT(EPOCH FROM r.resposta - r.criado_em) / 60))::int AS mediana_min,
                COUNT(r.resposta)::int AS com_resposta,
                COUNT(*) FILTER (WHERE r.resposta IS NULL)::int AS sem_resposta,
                (SELECT COUNT(*) FROM f WHERE f.status = 'CONCLUIDA' AND f.vencimento IS NOT NULL)::int AS com_vencimento,
                (SELECT COUNT(*) FROM f WHERE f.status = 'CONCLUIDA' AND f.vencimento IS NOT NULL
                    AND (f.concluido_em AT TIME ZONE '${FUSO}')::date <= f.vencimento)::int AS no_prazo
           FROM r`,
        params
      ),
      // Concluídas dentro do vencimento, por setor de destino.
      pool.query(
        `WITH f AS (${filtradas})
         SELECT s.id, s.nome,
                COUNT(DISTINCT f.id)::int AS com_vencimento,
                COUNT(DISTINCT f.id) FILTER (
                  WHERE (f.concluido_em AT TIME ZONE '${FUSO}')::date <= f.vencimento)::int AS no_prazo
           FROM f
           JOIN help001.tarefa_destinos td ON td.tarefa_id = f.id
           JOIN help001.setores s ON s.id = td.setor_id
          WHERE f.status = 'CONCLUIDA' AND f.vencimento IS NOT NULL
          GROUP BY s.id, s.nome
          ORDER BY com_vencimento DESC, s.nome LIMIT 8`,
        params
      ),
      // Concluídas dentro do vencimento, por responsável (data em que ELE concluiu).
      pool.query(
        `WITH f AS (${filtradas})
         SELECT u.id, u.nome,
                COUNT(DISTINCT f.id)::int AS com_vencimento,
                COUNT(DISTINCT f.id) FILTER (
                  WHERE (ta.concluida_em AT TIME ZONE '${FUSO}')::date <= f.vencimento)::int AS no_prazo
           FROM f
           JOIN help001.tarefa_destinos td ON td.tarefa_id = f.id
           JOIN help001.tarefa_atribuicoes ta ON ta.destino_id = td.id AND ta.status = 'CONCLUIDA'
           JOIN help001.usuarios u ON u.id = ta.usuario_id
          WHERE f.vencimento IS NOT NULL AND ta.concluida_em IS NOT NULL
          GROUP BY u.id, u.nome
          ORDER BY com_vencimento DESC, u.nome LIMIT 10`,
        params
      ),
      // Tarefas cujo plano/prazo mudou 3 vezes ou mais.
      pool.query(
        `WITH f AS (${filtradas})
         SELECT f.id, f.titulo, f.status, COUNT(*)::int AS trocas
           FROM f
           JOIN help001.tarefa_historico h ON h.tarefa_id = f.id
          WHERE h.acao IN ('PLANEJAMENTO_ALTERADO', 'PRAZO_ALTERADO')
          GROUP BY f.id, f.titulo, f.status
         HAVING COUNT(*) >= 3
          ORDER BY trocas DESC, f.id DESC LIMIT 10`,
        params
      )
    ]);

    res.json({
      passo: passo === 'week' ? 'semana' : 'dia',
      evolucao: evolucao.rows,
      situacao: situacao.rows,
      setores: setores.rows,
      responsaveis: responsaveis.rows,
      resposta: resposta.rows[0],
      prazo_setores: prazoSetores.rows,
      prazo_responsaveis: prazoPessoas.rows,
      replanejadas: replanejadas.rows
    });
  } catch (erro) {
    next(erro);
  }
});

// GET /api/consulta?de=&ate=&empresa_id=&setor_id=&responsavel_id=&status=&prioridade=&situacao=&texto=&pagina=
router.get('/', async (req, res, next) => {
  try {
    const { where, params } = montarFiltros(req.query, req.usuarioAtual);

    if (req.query.formato === 'csv') {
      const { rows } = await pool.query(
        `SELECT ${COLUNAS} ${JUNCOES} ${where}
          ${ordenacao(req.query)}
          LIMIT ${LIMITE_CSV}`,
        params
      );
      const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: FUSO });
      res.set({
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="consulta_${hoje}.csv"`
      });
      return res.send(csv(rows));
    }

    const pagina = Math.max(1, Math.min(10000, Number(req.query.pagina) || 1));

    const [itens, resumo] = await Promise.all([
      pool.query(
        `SELECT ${COLUNAS} ${JUNCOES} ${where}
          ${ordenacao(req.query)}
          LIMIT ${POR_PAGINA} OFFSET ${(pagina - 1) * POR_PAGINA}`,
        params
      ),
      pool.query(
        `SELECT
           COUNT(*) AS total,
           COUNT(*) FILTER (WHERE t.status IN ('PENDENTE', 'EM_ANDAMENTO')) AS em_aberto,
           COUNT(*) FILTER (WHERE t.status = 'CONCLUIDA') AS concluidas,
           COUNT(*) FILTER (WHERE t.status = 'CANCELADA') AS canceladas,
           -- Indicadores: urgentes concluídas e quantas delas sem estourar os 5 minutos.
           COUNT(*) FILTER (WHERE t.prioridade = 'URGENTE' AND t.status = 'CONCLUIDA') AS urgentes_concluidas,
           COUNT(*) FILTER (WHERE t.prioridade = 'URGENTE' AND t.status = 'CONCLUIDA'
             AND NOT EXISTS (
               SELECT 1 FROM help001.tarefa_destinos td
                 JOIN help001.tarefa_atribuicoes ta ON ta.destino_id = td.id
                WHERE td.tarefa_id = t.id AND ta.prazo_urgente_excedido_em IS NOT NULL
             )) AS urgentes_no_prazo,
           COUNT(*) FILTER (WHERE t.status IN ('PENDENTE', 'EM_ANDAMENTO')
                              AND t.vencimento < current_date) AS atrasadas,
           COUNT(*) FILTER (WHERE EXISTS (
             SELECT 1 FROM help001.tarefa_destinos td
               JOIN help001.tarefa_atribuicoes ta ON ta.destino_id = td.id
              WHERE td.tarefa_id = t.id AND ta.prazo_urgente_excedido_em IS NOT NULL
           )) AS urgentes_fora_do_prazo,
           round(avg(EXTRACT(EPOCH FROM t.concluido_em - t.criado_em) / 60)
                 FILTER (WHERE t.status = 'CONCLUIDA'))::int AS media_minutos_resolucao
         ${JUNCOES} ${where}`,
        params
      )
    ]);

    res.json({
      pagina,
      por_pagina: POR_PAGINA,
      resumo: resumo.rows[0],
      itens: itens.rows
    });
  } catch (erro) {
    next(erro);
  }
});

module.exports = router;
