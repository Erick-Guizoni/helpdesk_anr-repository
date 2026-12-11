// /api/tarefas — Listas: pessoas, modelos, quadro (minhas), catálogo, urgentes e caixa de entrada.
// (Parte de server/routes/tarefas.js, dividido em módulos sem mudar o código.)
const pool = require("../../db");
const { podeGerenciarModelos } = require("../../middleware/auth");
const urgencia = require("../../services/urgencia");
const {
  FILTROS_CAIXA,
  POR_PAGINA,
  ORDEM_CAIXA,
} = require("./comum");

module.exports = function registrarRotas(router) {

  // GET /api/tarefas/pessoas
  // Colaboradores ativos para escolher no Criar tarefa (nome e setor).
  router.get("/pessoas", async (req, res, next) => {
    try {
      const { rows } = await pool.query(
        `SELECT u.id, u.nome, s.nome AS setor
           FROM help001.usuarios u
           JOIN help001.setores s ON s.id = u.setor_id AND s.ativo
          WHERE u.ativo
          ORDER BY u.nome`,
      );
      res.json({ pessoas: rows });
    } catch (erro) {
      next(erro);
    }
  });

  // GET /api/tarefas/modelos?busca=
  // Lista as tarefas modelo ativas (todos veem e podem usar). pode_gerenciar
  // diz se o usuário cria/edita modelos (aba "Gerenciar modelos").
  router.get("/modelos", async (req, res, next) => {
    const busca = typeof req.query.busca === "string" ? req.query.busca.trim().slice(0, 100) : "";
    try {
      const params = [];
      let filtro = "";
      if (busca) {
        const numero = /^#?\d+$/.test(busca) ? Number(busca.replace("#", "")) : null;
        params.push(`%${busca.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
        filtro = `AND (t.titulo ILIKE $1 OR EXISTS (
                     SELECT 1 FROM help001.tarefa_destinos d2
                       JOIN help001.setores s2 ON s2.id = d2.setor_id
                       LEFT JOIN help001.assuntos a2 ON a2.id = d2.assunto_id
                      WHERE d2.tarefa_id = t.id
                        AND (s2.nome ILIKE $1 OR a2.nome ILIKE $1 OR d2.assunto_livre ILIKE $1))
                   ${numero ? `OR t.id = ${numero}` : ""})`;
      }
      const { rows } = await pool.query(
        `SELECT t.id, t.titulo, t.criado_em, u.nome AS criador_nome,
                (SELECT string_agg(DISTINCT s.nome, ', ')
                   FROM help001.tarefa_destinos d JOIN help001.setores s ON s.id = d.setor_id
                  WHERE d.tarefa_id = t.id) AS setores,
                (SELECT string_agg(DISTINCT COALESCE(a.nome, d.assunto_livre), ', ')
                   FROM help001.tarefa_destinos d LEFT JOIN help001.assuntos a ON a.id = d.assunto_id
                  WHERE d.tarefa_id = t.id) AS assuntos,
                (SELECT COUNT(DISTINCT ta.usuario_id)
                   FROM help001.tarefa_destinos d JOIN help001.tarefa_atribuicoes ta ON ta.destino_id = d.id
                  WHERE d.tarefa_id = t.id AND ta.status IN ('PENDENTE', 'EM_ANDAMENTO', 'CONCLUIDA'))::int AS pessoas,
                (SELECT COUNT(*) FROM help001.tarefa_checklist c WHERE c.tarefa_id = t.id)::int AS itens
           FROM help001.tarefas t
           JOIN help001.usuarios u ON u.id = t.criador_id
          WHERE t.eh_modelo AND t.status <> 'CANCELADA' ${filtro}
          ORDER BY lower(t.titulo), t.id`,
        params,
      );
      res.json({ itens: rows, pode_gerenciar: podeGerenciarModelos(req.usuarioAtual) });
    } catch (erro) {
      next(erro);
    }
  });

  // GET /api/tarefas/minhas
  // Atribuições do usuário autenticado, usadas no quadro "Atribuídas a mim".
  // Datas do tipo date saem como texto 'YYYY-MM-DD' para não sofrer com fuso.
  router.get("/minhas", async (req, res, next) => {
    try {
      const { rows } = await pool.query(
        `SELECT
           ta.id AS atribuicao_id,
           ta.status AS status_atribuicao,
           ta.atribuida_em,
           ta.aberta_em,
           ta.concluida_em,
           to_char(ta.planejado_para, 'YYYY-MM-DD') AS planejado_para,
           t.eh_modelo,
           t.id AS tarefa_id,
           t.titulo,
           t.prioridade,
           t.status AS status_tarefa,
           t.criado_em,
           to_char(t.vencimento, 'YYYY-MM-DD') AS vencimento,
           criador.nome AS autor,
           empresa.nome AS empresa_origem,
           setor.nome AS setor,
           COALESCE(td.assunto_livre, assunto.nome) AS assunto,
           (SELECT COUNT(*) FROM help001.tarefa_checklist c
             WHERE c.tarefa_id = t.id) AS checklist_total,
           (SELECT COUNT(*) FROM help001.tarefa_checklist c
             WHERE c.tarefa_id = t.id AND c.concluido) AS checklist_feitos,
           -- Lembrete mais próximo do checklist (itens não feitos, sem dono ou meus).
           (SELECT to_char(min(c.lembrete_em), 'YYYY-MM-DD') FROM help001.tarefa_checklist c
             WHERE c.tarefa_id = t.id AND NOT c.concluido AND c.lembrete_em IS NOT NULL
               AND (NOT EXISTS (SELECT 1 FROM help001.tarefa_checklist_responsaveis cr WHERE cr.item_id = c.id)
                    OR EXISTS (SELECT 1 FROM help001.tarefa_checklist_responsaveis cr
                                WHERE cr.item_id = c.id AND cr.usuario_id = $1))) AS lembrete_checklist,
           -- Outras pessoas com a parte em aberto (para "finalizar para todos").
           (SELECT COUNT(*) FROM help001.tarefa_atribuicoes x
              JOIN help001.tarefa_destinos y ON y.id = x.destino_id
             WHERE y.tarefa_id = t.id AND x.id <> ta.id
               AND x.status IN ('PENDENTE', 'EM_ANDAMENTO')) AS outros_em_aberto
         FROM help001.tarefa_atribuicoes ta
         JOIN help001.tarefa_destinos td
           ON td.id = ta.destino_id
         JOIN help001.tarefas t
           ON t.id = td.tarefa_id
         JOIN help001.usuarios criador
           ON criador.id = t.criador_id
         JOIN help001.empresas empresa
           ON empresa.id = t.empresa_origem_id
         JOIN help001.setores setor
           ON setor.id = td.setor_id
         LEFT JOIN help001.assuntos assunto
           ON assunto.id = td.assunto_id
         WHERE ta.usuario_id = $1
           AND ta.status NOT IN ('CANCELADA', 'ENCAMINHADA')
           AND t.status <> 'CANCELADA'
           -- Tarefa modelo não entra no quadro (só em Criar tarefa e nos Modelos).
           AND NOT t.eh_modelo
           -- Concluídas só dos últimos 15 dias, para o quadro não crescer sem fim.
           AND (ta.status <> 'CONCLUIDA' OR ta.concluida_em > now() - interval '15 days')
         ORDER BY
           CASE WHEN ta.status = 'CONCLUIDA' THEN 1 ELSE 0 END,
           -- Concluídas: a concluída mais recente primeiro.
           CASE WHEN ta.status = 'CONCLUIDA' THEN ta.concluida_em END DESC NULLS LAST,
           CASE WHEN t.prioridade = 'URGENTE' THEN 0 ELSE 1 END,
           t.vencimento ASC NULLS LAST,
           t.criado_em DESC,
           ta.id DESC
         LIMIT 300`,
        [req.usuarioAtual.id],
      );

      res.json({ tarefas: rows });
    } catch (erro) {
      next(erro);
    }
  });

  // GET /api/tarefas/catalogo
  // O catálogo ajuda a montar o formulário; a criação valida tudo novamente.
  router.get("/catalogo", async (req, res, next) => {
    try {
      const [setores, assuntos, usuarios] = await Promise.all([
        pool.query(
          `SELECT id, nome
             FROM help001.setores
            WHERE ativo = true
            ORDER BY nome`,
        ),
        pool.query(
          `SELECT id, setor_id, nome, somente_gestor,
                  permite_responsavel_livre
             FROM help001.assuntos
            WHERE ativo = true
            ORDER BY nome`,
        ),
        // coringa: aparece em qualquer setor/assunto; gestor: pode receber
        // assuntos "só de gestores" (gestor do setor ou perfil que vê todos).
        pool.query(
          `SELECT u.id, u.nome, u.setor_id, u.perfil_id,
                  ar.assunto_id,
                  p.recebe_qualquer_assunto AS coringa,
                  (p.eh_gestor OR p.ve_todos_setores) AS gestor
             FROM help001.usuarios u
             JOIN help001.usuario_acesso p ON p.usuario_id = u.id
             LEFT JOIN help001.assunto_responsaveis ar
               ON ar.usuario_id = u.id
            WHERE u.ativo = true
            ORDER BY u.nome`,
        ),
      ]);

      res.json({
        setores: setores.rows,
        assuntos: assuntos.rows,
        usuarios: usuarios.rows,
      });
    } catch (erro) {
      next(erro);
    }
  });

  /*
    POST /api/tarefas

    Exemplo de corpo:
    {
      "titulo": "Assinatura de contrato",
      "descricao": "Descrição em texto simples",
      "prioridade": "NORMAL",
      "data_inicio": "2026-11-03",
      "vencimento": "2026-11-06",
      "destinos": [
        {
          "setor_id": 8,
          "assunto_id": 6,
          "usuario_ids": [3, 4]
        }
      ],
      "checklist": [
        "Conferir documentos",
        { "texto": "Assinar contrato", "grupo": "Checklist Erick" }
      ]
    }

    Checklist é opcional. Cada item pode ser só o texto ou { texto, grupo };
    o grupo é o nome da checklist (ex.: "Checklist Erick"). Para assunto livre, assunto_id deve ser null
    e assunto_livre deve conter o texto informado pelo usuário.

    A descrição é texto simples. Esta rota ainda não recebe anexos,
    HTML fornecido pelo cliente nem recorrência.
  */

  // GET /api/tarefas/urgentes
  // Aba Urgentes: minhas urgentes em aberto; gestor vê também as do seu setor.
  router.get("/urgentes", async (req, res, next) => {
    try {
      res.json({
        itens: await urgencia.listarUrgentes(req.usuarioAtual),
        alerta_gestor_min: urgencia.ALERTA_GESTOR_MIN,
        prazo_min: urgencia.PRAZO_MIN,
      });
    } catch (erro) {
      next(erro);
    }
  });

  router.get("/caixa", async (req, res, next) => {
    const caixa = req.query.caixa === "enviadas" ? "enviadas" : "recebidas";
    const filtro = FILTROS_CAIXA.has(req.query.filtro) ? req.query.filtro : "tudo";
    // "Modelos" lista as tarefas modelo de todos (formato de "enviadas").
    const base = filtro === "modelos" ? "enviadas" : caixa;
    const busca =
      typeof req.query.busca === "string" ? req.query.busca.trim().slice(0, 100) : "";
    const pagina = Math.max(1, Math.min(1000, Number(req.query.pagina) || 1));
    const colunaOrdem = ORDEM_CAIXA[base][req.query.ordem];
    const direcao = req.query.direcao === "desc" ? "DESC" : "ASC";
    const ordemEscolhida = colunaOrdem
      ? `${colunaOrdem} ${direcao} NULLS LAST,`
      : "";

    // Em recebidas vale o estado da MINHA atribuição; em enviadas, o da tarefa.
    const status = base === "recebidas" ? "ta.status" : "t.status";
    const aberta = `${status} IN ('PENDENTE', 'EM_ANDAMENTO') AND t.status <> 'CANCELADA'`;

    // Atrasada = mesma regra do quadro: vencida e sem plano para hoje ou depois.
    const atrasada = base === "recebidas"
      ? `t.vencimento < current_date AND (ta.planejado_para IS NULL OR ta.planejado_para < current_date)`
      : `t.vencimento < current_date`;
    const condicoes = {
      tudo: "true",
      abertas: aberta,
      concluidas: `${status} = 'CONCLUIDA'`,
      canceladas: "t.status = 'CANCELADA'",
      atrasadas: `${aberta} AND ${atrasada}`,
      urgentes: "t.prioridade = 'URGENTE'",
      normais: "t.prioridade = 'NORMAL'",
      sem_data: "t.vencimento IS NULL",
    };
    // Tarefas modelo só aparecem no filtro "Modelos" (de todos); nos outros
    // filtros ficam de fora (também não estão no quadro nem nos contadores).
    const condicaoModelo = filtro === "modelos" ? "t.eh_modelo AND t.status <> 'CANCELADA'" : "NOT t.eh_modelo";
    if (filtro === "modelos") condicoes.modelos = "true";

    // Prazo/Lembrete: o lembrete mais próximo do checklist (itens não feitos;
    // na recebida, só os sem dono ou meus).
    const lembreteLateral = (soMeus) => `LEFT JOIN LATERAL (
        SELECT min(c.lembrete_em) AS lembrete
          FROM help001.tarefa_checklist c
         WHERE c.tarefa_id = t.id AND NOT c.concluido AND c.lembrete_em IS NOT NULL
           ${soMeus ? `AND (NOT EXISTS (SELECT 1 FROM help001.tarefa_checklist_responsaveis cr WHERE cr.item_id = c.id)
                OR EXISTS (SELECT 1 FROM help001.tarefa_checklist_responsaveis cr
                            WHERE cr.item_id = c.id AND cr.usuario_id = $1))` : ""}
      ) lem ON true`;

    // Ordem padrão (sem clicar no cabeçalho): urgentes abertas; atrasadas;
    // de hoje (vencimento, plano ou lembrete); depois pela data mais próxima
    // entre plano, lembrete e vencimento; sem data no fim das abertas.
    // Concluídas: a concluída mais recente primeiro.
    const ordemPadrao = base === "recebidas"
      ? `(${aberta} AND t.prioridade = 'URGENTE') DESC,
           (${aberta}) DESC,
           CASE WHEN NOT (${aberta}) THEN NULL
                WHEN ${atrasada} THEN 0
                WHEN t.vencimento = current_date OR ta.planejado_para = current_date
                     OR lem.lembrete <= current_date THEN 1
                ELSE 2 END ASC NULLS LAST,
           CASE WHEN ${aberta} THEN LEAST(ta.planejado_para, lem.lembrete, t.vencimento) END ASC NULLS LAST,
           CASE WHEN ta.status = 'CONCLUIDA' THEN ta.concluida_em END DESC NULLS LAST,
           ta.atribuida_em DESC,
           ta.id DESC`
      : `(${aberta} AND t.prioridade = 'URGENTE') DESC,
           (${aberta}) DESC,
           CASE WHEN NOT (${aberta}) THEN NULL
                WHEN ${atrasada} THEN 0
                WHEN t.vencimento = current_date OR lem.lembrete <= current_date THEN 1
                ELSE 2 END ASC NULLS LAST,
           CASE WHEN ${aberta} THEN LEAST(lem.lembrete, t.vencimento) END ASC NULLS LAST,
           CASE WHEN t.status = 'CONCLUIDA' THEN t.concluido_em END DESC NULLS LAST,
           t.criado_em DESC,
           t.id DESC`;

    const params = [req.usuarioAtual.id];
    let condicaoBusca = "true";

    if (busca) {
      const numero = Number(busca.replace(/^#/, ""));
      params.push(busca.replace(/[\\%_]/g, "\\$&"));
      condicaoBusca = `(t.titulo ILIKE '%' || $2 || '%'
                        OR criador.nome ILIKE '%' || $2 || '%'`;
      if (Number.isSafeInteger(numero) && numero > 0) {
        params.push(numero);
        condicaoBusca += ` OR t.id = $3`;
      }
      condicaoBusca += ")";
    }

    params.push(POR_PAGINA, (pagina - 1) * POR_PAGINA);
    const pLimite = `$${params.length - 1}`;
    const pDeslocamento = `$${params.length}`;

    // "Lida" = abri a tarefa depois da última novidade de outra pessoa
    // (criação, atribuição para mim ou resposta).
    const ultimaNovidade = (base) => `GREATEST(
        ${base},
        (SELECT max(m.criado_em) FROM help001.tarefa_mensagens m
          WHERE m.tarefa_id = t.id AND m.autor_id <> $1)
      )`;

    const sql = base === "recebidas"
      ? `SELECT
           ta.id AS atribuicao_id,
           ta.status AS status_atribuicao,
           ta.atribuida_em,
           ta.aberta_em,
           ta.concluida_em,
           to_char(ta.planejado_para, 'YYYY-MM-DD') AS planejado_para,
           to_char(lem.lembrete, 'YYYY-MM-DD') AS lembrete,
           t.eh_modelo,
           t.id AS tarefa_id, t.titulo, t.prioridade,
           t.status AS status_tarefa, t.criado_em,
           to_char(t.vencimento, 'YYYY-MM-DD') AS vencimento,
           criador.nome AS autor,
           empresa.nome AS empresa_origem,
           setor.nome AS setor,
           COALESCE(td.assunto_livre, assunto.nome) AS assunto,
           COALESCE(l.lida_em >= ${ultimaNovidade("ta.atribuida_em")}, false) AS lida,
           COUNT(*) OVER () AS total
         FROM help001.tarefa_atribuicoes ta
         JOIN help001.tarefa_destinos td ON td.id = ta.destino_id
         JOIN help001.tarefas t ON t.id = td.tarefa_id
         JOIN help001.usuarios criador ON criador.id = t.criador_id
         JOIN help001.empresas empresa ON empresa.id = t.empresa_origem_id
         JOIN help001.setores setor ON setor.id = td.setor_id
         LEFT JOIN help001.assuntos assunto ON assunto.id = td.assunto_id
         LEFT JOIN help001.tarefa_leituras l
           ON l.tarefa_id = t.id AND l.usuario_id = $1
         ${lembreteLateral(true)}
         WHERE ta.usuario_id = $1
           AND ta.status <> 'CANCELADA'
           AND ${condicaoModelo}
           AND ${condicoes[filtro]}
           AND ${condicaoBusca}
         ORDER BY
           ${ordemEscolhida}
           ${ordemPadrao}
         LIMIT ${pLimite} OFFSET ${pDeslocamento}`
      : `SELECT
           t.id AS tarefa_id, t.titulo, t.prioridade,
           t.status AS status_tarefa, t.criado_em,
           t.concluido_em AS concluida_em,
           NULL AS planejado_para,
           to_char(lem.lembrete, 'YYYY-MM-DD') AS lembrete,
           t.eh_modelo,
           to_char(t.vencimento, 'YYYY-MM-DD') AS vencimento,
           criador.nome AS autor,
           empresa.nome AS empresa_origem,
           (SELECT string_agg(DISTINCT s.nome, ', ')
              FROM help001.tarefa_destinos td
              JOIN help001.setores s ON s.id = td.setor_id
             WHERE td.tarefa_id = t.id) AS setor,
           (SELECT string_agg(DISTINCT u.nome, ', ')
              FROM help001.tarefa_destinos td
              JOIN help001.tarefa_atribuicoes ta ON ta.destino_id = td.id
              JOIN help001.usuarios u ON u.id = ta.usuario_id
             WHERE td.tarefa_id = t.id
               AND ta.status NOT IN ('CANCELADA', 'ENCAMINHADA')) AS responsaveis,
           (COALESCE(l.lida_em, t.criado_em) >= ${ultimaNovidade("t.criado_em")}) AS lida,
           COUNT(*) OVER () AS total
         FROM help001.tarefas t
         JOIN help001.usuarios criador ON criador.id = t.criador_id
         JOIN help001.empresas empresa ON empresa.id = t.empresa_origem_id
         LEFT JOIN help001.tarefa_leituras l
           ON l.tarefa_id = t.id AND l.usuario_id = $1
         ${lembreteLateral(false)}
         WHERE ${filtro === "modelos" ? "true" : "t.criador_id = $1"}
           AND ${condicaoModelo}
           AND ${condicoes[filtro]}
           AND ${condicaoBusca}
         ORDER BY
           ${ordemEscolhida}
           ${filtro === "modelos" ? "t.titulo ASC," : ""}
           ${ordemPadrao}
         LIMIT ${pLimite} OFFSET ${pDeslocamento}`;

    try {
      const { rows } = await pool.query(sql, params);
      const total = rows[0]?.total ?? 0;

      res.json({
        caixa,
        filtro,
        pagina,
        por_pagina: POR_PAGINA,
        total,
        itens: rows.map(({ total: _total, ...item }) => item),
      });
    } catch (erro) {
      next(erro);
    }
  });
};
