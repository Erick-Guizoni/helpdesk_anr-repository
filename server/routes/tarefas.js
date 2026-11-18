const express = require("express");
const pool = require("../db");
const { carregarUsuario, PERFIL } = require("../middleware/auth");
const sse = require("../services/sse");
const { avisar, TIPO } = require("../services/avisos");
const { podeVerTarefa, podeEncaminhar } = require("../middleware/permissao");
const urgencia = require("../services/urgencia");
const recorrencia = require("../services/recorrencia");

const router = express.Router();

function idValido(valor) {
  const numero = Number(valor);
  return Number.isSafeInteger(numero) && numero > 0 ? numero : null;
}

function dataValida(valor) {
  if (valor == null || valor === "") return null;

  if (typeof valor !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) {
    return false;
  }

  const data = new Date(`${valor}T12:00:00Z`);

  return !Number.isNaN(data.getTime()) &&
    data.toISOString().slice(0, 10) === valor
    ? valor
    : false;
}

// Sessão válida e senha já trocada; preenche req.usuarioAtual.
router.use(carregarUsuario);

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
         to_char(ta.planejado_para, 'YYYY-MM-DD') AS planejado_para,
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
         -- Concluídas só dos últimos 14 dias, para o quadro não crescer sem fim.
         AND (ta.status <> 'CONCLUIDA' OR ta.concluida_em > now() - interval '14 days')
       ORDER BY
         CASE WHEN ta.status = 'CONCLUIDA' THEN 1 ELSE 0 END,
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

// Confere um destino (setor, assunto e responsáveis) e devolve os dados limpos.
// Usado ao criar a tarefa e ao atribuir mais pessoas depois.
// Lança erro com httpStatus 400 se algo estiver errado.
async function validarDestino(client, destino) {
  const setorId = idValido(destino?.setor_id);

  const assuntoId =
    destino?.assunto_id == null || destino.assunto_id === ""
      ? null
      : idValido(destino.assunto_id);

  const assuntoLivre =
    typeof destino?.assunto_livre === "string"
      ? destino.assunto_livre.trim()
      : "";

  const usuarioIds = destino?.usuario_ids;

  if (
    !setorId ||
    (destino?.assunto_id != null &&
      destino.assunto_id !== "" &&
      !assuntoId) ||
    !Array.isArray(usuarioIds) ||
    usuarioIds.length < 1 ||
    usuarioIds.length > 100 ||
    usuarioIds.some((id) => !idValido(id))
  ) {
    throw Object.assign(new Error("Destino ou responsáveis inválidos."), {
      httpStatus: 400,
    });
  }

  const ids = usuarioIds.map(Number);

  if (new Set(ids).size !== ids.length) {
    throw Object.assign(
      new Error("Há responsáveis repetidos no destino."),
      { httpStatus: 400 },
    );
  }

  const setorResult = await client.query(
    `SELECT id
       FROM help001.setores
      WHERE id = $1 AND ativo = true`,
    [setorId],
  );

  if (!setorResult.rows.length) {
    throw Object.assign(new Error("Setor inválido ou inativo."), {
      httpStatus: 400,
    });
  }

  let assunto = null;

  if (assuntoId) {
    const assuntoResult = await client.query(
      `SELECT id, somente_gestor, permite_responsavel_livre
         FROM help001.assuntos
        WHERE id = $1 AND setor_id = $2 AND ativo = true`,
      [assuntoId, setorId],
    );

    assunto = assuntoResult.rows[0];

    if (!assunto) {
      throw Object.assign(
        new Error("Assunto inválido para o setor escolhido."),
        { httpStatus: 400 },
      );
    }
  }

  // "Outros Assuntos" é armazenado como texto livre, sem assunto_id.
  const usaTextoLivre = !assuntoId || assunto.permite_responsavel_livre;

  if (
    (usaTextoLivre && (!assuntoLivre || assuntoLivre.length > 150)) ||
    (!usaTextoLivre && assuntoLivre)
  ) {
    throw Object.assign(
      new Error("Informe o assunto corretamente para este destino."),
      { httpStatus: 400 },
    );
  }

  // Perfil coringa (recebe_qualquer_assunto) pode receber em qualquer setor e
  // assunto; perfil que enxerga todos os setores conta como gestor.
  const usuariosResult = await client.query(
    `SELECT u.id, u.setor_id, u.perfil_id,
            p.recebe_qualquer_assunto AS coringa,
            (p.eh_gestor OR p.ve_todos_setores) AS gestor
       FROM help001.usuarios u
       JOIN help001.usuario_acesso p ON p.usuario_id = u.id
      WHERE u.id = ANY($1::bigint[]) AND u.ativo = true
      FOR SHARE OF u`,
    [ids],
  );

  if (
    usuariosResult.rows.length !== ids.length ||
    usuariosResult.rows.some(
      (usuario) =>
        (usuario.setor_id !== setorId && !usuario.coringa) ||
        (assunto?.somente_gestor && !usuario.gestor && !usuario.coringa),
    )
  ) {
    throw Object.assign(
      new Error("Selecione responsáveis ativos e elegíveis do setor."),
      { httpStatus: 400 },
    );
  }

  const precisamVinculo = usuariosResult.rows
    .filter((usuario) => !usuario.coringa)
    .map((usuario) => Number(usuario.id));

  if (assunto && !assunto.permite_responsavel_livre && precisamVinculo.length) {
    const vinculosResult = await client.query(
      `SELECT usuario_id
         FROM help001.assunto_responsaveis
        WHERE assunto_id = $1
          AND usuario_id = ANY($2::bigint[])`,
      [assuntoId, precisamVinculo],
    );

    if (vinculosResult.rows.length !== precisamVinculo.length) {
      throw Object.assign(
        new Error("Um responsável não está vinculado ao assunto."),
        { httpStatus: 400 },
      );
    }
  }

  return {
    setorId,
    assuntoId: usaTextoLivre ? null : assuntoId,
    assuntoLivre: usaTextoLivre ? assuntoLivre : null,
    usuarioIds: ids,
  };
}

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

// GET /api/tarefas/caixa?caixa=recebidas|enviadas&filtro=...&busca=...&pagina=1
// Caixa de entrada: recebidas (minhas atribuições) ou enviadas (que criei).
// Filtros: tudo, abertas, concluidas, atrasadas, urgentes, normais, sem_data.
const FILTROS_CAIXA = new Set([
  "tudo", "abertas", "concluidas", "atrasadas", "urgentes", "normais", "sem_data",
]);
const POR_PAGINA = 50;

// Ordenação pelo cabeçalho da lista (?ordem=coluna&direcao=asc|desc).
// Só colunas desta lista; sem ordem, vale a ordem padrão (urgentes abertas primeiro).
const ORDEM_CAIXA = {
  recebidas: {
    numero: "t.id", titulo: "t.titulo", pessoa: "criador.nome", filial: "empresa.nome",
    vencimento: "t.vencimento", data: "ta.atribuida_em", situacao: "ta.status",
  },
  enviadas: {
    numero: "t.id", titulo: "t.titulo", pessoa: "responsaveis", filial: "empresa.nome",
    vencimento: "t.vencimento", data: "t.criado_em", situacao: "t.status",
  },
};

router.get("/caixa", async (req, res, next) => {
  const caixa = req.query.caixa === "enviadas" ? "enviadas" : "recebidas";
  const filtro = FILTROS_CAIXA.has(req.query.filtro) ? req.query.filtro : "tudo";
  const busca =
    typeof req.query.busca === "string" ? req.query.busca.trim().slice(0, 100) : "";
  const pagina = Math.max(1, Math.min(1000, Number(req.query.pagina) || 1));
  const colunaOrdem = ORDEM_CAIXA[caixa][req.query.ordem];
  const direcao = req.query.direcao === "desc" ? "DESC" : "ASC";
  const ordemEscolhida = colunaOrdem
    ? `${colunaOrdem} ${direcao} NULLS LAST,`
    : "";

  // Em recebidas vale o estado da MINHA atribuição; em enviadas, o da tarefa.
  const status = caixa === "recebidas" ? "ta.status" : "t.status";
  const aberta = `${status} IN ('PENDENTE', 'EM_ANDAMENTO')`;

  const condicoes = {
    tudo: "true",
    abertas: aberta,
    concluidas: `${status} = 'CONCLUIDA'`,
    atrasadas: `${aberta} AND t.vencimento < current_date`,
    urgentes: "t.prioridade = 'URGENTE'",
    normais: "t.prioridade = 'NORMAL'",
    sem_data: "t.vencimento IS NULL",
  };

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

  const sql = caixa === "recebidas"
    ? `SELECT
         ta.id AS atribuicao_id,
         ta.status AS status_atribuicao,
         ta.atribuida_em,
         ta.aberta_em,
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
       WHERE ta.usuario_id = $1
         AND ta.status <> 'CANCELADA'
         AND ${condicoes[filtro]}
         AND ${condicaoBusca}
       ORDER BY
         ${ordemEscolhida}
         (${aberta} AND t.prioridade = 'URGENTE') DESC,
         (${aberta}) DESC,
         ta.atribuida_em DESC,
         ta.id DESC
       LIMIT ${pLimite} OFFSET ${pDeslocamento}`
    : `SELECT
         t.id AS tarefa_id, t.titulo, t.prioridade,
         t.status AS status_tarefa, t.criado_em,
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
       WHERE t.criador_id = $1
         AND ${condicoes[filtro]}
         AND ${condicaoBusca}
       ORDER BY
         ${ordemEscolhida}
         (${aberta} AND t.prioridade = 'URGENTE') DESC,
         (${aberta}) DESC,
         t.criado_em DESC,
         t.id DESC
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

// GET /api/tarefas/:id
router.get("/:id", async (req, res, next) => {
  const tarefaId = idValido(req.params.id);

  if (!tarefaId) {
    return res.status(400).json({ erro: "ID de tarefa inválido." });
  }

  try {
    const usuario = req.usuarioAtual;

    // Mesma resposta para tarefa inexistente e tarefa sem autorização.
    if (!(await podeVerTarefa(pool, tarefaId, usuario))) {
      return res.status(404).json({ erro: "Tarefa não encontrada." });
    }

    // Abriu a tarefa: as notificações dela no sino passam a contar como lidas.
    pool.query(
      `UPDATE help001.notificacoes SET lida_em = now()
        WHERE usuario_id = $1 AND tarefa_id = $2 AND lida_em IS NULL`,
      [usuario.id, tarefaId],
    ).catch((erro) => console.error("Erro ao marcar notificações:", erro.message));

    const [
      tarefaResult,
      destinosResult,
      checklistResult,
      historicoResult,
      mensagensResult,
      arquivosResult,
    ] = await Promise.all([
      pool.query(
        `SELECT
           t.id, t.titulo, t.descricao_html, t.prioridade, t.status,
           to_char(t.data_inicio, 'YYYY-MM-DD') AS data_inicio,
           to_char(t.vencimento, 'YYYY-MM-DD') AS vencimento,
           t.criado_em, t.concluido_em, t.criador_id,
           criador.nome AS autor,
           empresa.nome AS empresa_origem
         FROM help001.tarefas t
         JOIN help001.usuarios criador ON criador.id = t.criador_id
         JOIN help001.empresas empresa ON empresa.id = t.empresa_origem_id
         WHERE t.id = $1`,
        [tarefaId],
      ),
      pool.query(
        `SELECT
           td.id, td.setor_id, td.assunto_id, setor.nome AS setor,
           COALESCE(td.assunto_livre, assunto.nome) AS assunto,
           td.assunto_livre,
           ta.id AS atribuicao_id, ta.status AS status_atribuicao,
           ta.usuario_id, (ta.usuario_id = $2) AS minha_atribuicao,
           ta.atribuida_em, ta.aberta_em, ta.concluida_em,
           usuario.nome AS responsavel
         FROM help001.tarefa_destinos td
         JOIN help001.setores setor ON setor.id = td.setor_id
         LEFT JOIN help001.assuntos assunto ON assunto.id = td.assunto_id
         LEFT JOIN help001.tarefa_atribuicoes ta ON ta.destino_id = td.id
         LEFT JOIN help001.usuarios usuario ON usuario.id = ta.usuario_id
         WHERE td.tarefa_id = $1
         ORDER BY td.id, ta.id`,
        [tarefaId, usuario.id],
      ),
      pool.query(
        `SELECT id, texto, concluido, ordem, grupo,
                (criado_por = $2) AS pode_excluir
         FROM help001.tarefa_checklist
         WHERE tarefa_id = $1
         ORDER BY ordem, id`,
        [tarefaId, usuario.id],
      ),
      pool.query(
        `SELECT h.id, h.acao, h.detalhes, h.criado_em,
                autor.nome AS autor
         FROM help001.tarefa_historico h
         LEFT JOIN help001.usuarios autor ON autor.id = h.autor_id
         WHERE h.tarefa_id = $1
         ORDER BY h.criado_em, h.id`,
        [tarefaId],
      ),
      pool.query(
        `SELECT m.id, m.texto, m.criado_em, m.autor_id,
                autor.nome AS autor
         FROM help001.tarefa_mensagens m
         JOIN help001.usuarios autor ON autor.id = m.autor_id
         WHERE m.tarefa_id = $1
         ORDER BY m.criado_em, m.id`,
        [tarefaId],
      ),
      pool.query(
        `SELECT a.id, a.nome_original, a.mime, a.tamanho_bytes, a.criado_em,
                autor.nome AS enviado_por
         FROM help001.tarefa_arquivos a
         JOIN help001.usuarios autor ON autor.id = a.enviado_por
         WHERE a.tarefa_id = $1
         ORDER BY a.criado_em, a.id`,
        [tarefaId],
      ),
    ]);

    // Agrupa as linhas das atribuições sem repetir o destino.
    const destinosPorId = new Map();

    for (const linha of destinosResult.rows) {
      if (!destinosPorId.has(linha.id)) {
        destinosPorId.set(linha.id, {
          id: linha.id,
          setor_id: linha.setor_id,
          assunto_id: linha.assunto_id,
          assunto_livre: linha.assunto_livre,
          setor: linha.setor,
          assunto: linha.assunto,
          responsaveis: [],
        });
      }

      if (linha.atribuicao_id != null) {
        destinosPorId.get(linha.id).responsaveis.push({
          atribuicao_id: linha.atribuicao_id,
          usuario_id: linha.usuario_id,
          nome: linha.responsavel,
          status: linha.status_atribuicao,
          atribuida_em: linha.atribuida_em,
          aberta_em: linha.aberta_em,
          concluida_em: linha.concluida_em,
          minha_atribuicao: linha.minha_atribuicao,
          pode_encaminhar: podeEncaminhar(usuario, {
            status: linha.status_atribuicao,
            usuario_id: linha.usuario_id,
            setor_id: linha.setor_id,
          }),
        });
      }
    }

    const tarefa = tarefaResult.rows[0];

    // Se a tarefa faz parte de uma série recorrente, mostra a regra.
    const recorrenciaResult = await pool.query(
      `SELECT r.id, r.frequencia, r.intervalo, r.modo, r.ativa,
              r.ocorrencias_criadas, r.max_ocorrencias,
              to_char(r.proxima_ocorrencia, 'YYYY-MM-DD') AS proxima_ocorrencia,
              to_char(r.termina_em, 'YYYY-MM-DD') AS termina_em,
              modelo.criador_id AS modelo_criador_id
         FROM help001.tarefas t
         JOIN help001.tarefa_recorrencias r ON r.id = t.recorrencia_id
         JOIN help001.tarefas modelo ON modelo.id = r.tarefa_modelo_id
        WHERE t.id = $1`,
      [tarefaId],
    );
    const serie = recorrenciaResult.rows[0];

    return res.json({
      tarefa,
      destinos: [...destinosPorId.values()],
      checklist: checklistResult.rows,
      historico: historicoResult.rows,
      mensagens: mensagensResult.rows,
      arquivos: arquivosResult.rows,
      recorrencia: serie
        ? {
            ...serie,
            modelo_criador_id: undefined,
            pode_parar:
              serie.ativa &&
              (serie.modelo_criador_id === usuario.id || usuario.perfil_id === 1),
          }
        : null,
      permissoes: {
        // Quem pode ver a tarefa pode responder, anexar e adicionar itens,
        // enquanto ela não estiver cancelada.
        pode_participar: tarefa.status !== "CANCELADA",
        // O título só pode ser corrigido por quem criou (ou o administrador).
        pode_editar_titulo:
          tarefa.status !== "CANCELADA" &&
          (Number(tarefa.criador_id) === Number(usuario.id) ||
            usuario.perfil_id === PERFIL.ADMINISTRADOR),
        pode_atribuir: podeAtribuir(tarefa, [...destinosPorId.values()], usuario),
      },
    });
  } catch (erro) {
    next(erro);
  }
});

// PATCH /api/tarefas/:id/checklist/:itemId
router.patch("/:id/checklist/:itemId", async (req, res, next) => {
  const tarefaId = idValido(req.params.id);
  const itemId = idValido(req.params.itemId);
  const concluido = req.body?.concluido;

  if (!tarefaId || !itemId || typeof concluido !== "boolean") {
    return res.status(400).json({
      erro: "Informe a tarefa, o item e o estado do checklist corretamente.",
    });
  }

  let client;

  try {
    client = await pool.connect();
    await client.query("BEGIN");

    const { rows } = await client.query(
      `UPDATE help001.tarefa_checklist tc
          SET concluido = $3
        WHERE tc.id = $2
          AND tc.tarefa_id = $1
          AND tc.concluido IS DISTINCT FROM $3
          AND EXISTS (
            SELECT 1
              FROM help001.tarefas t
             WHERE t.id = tc.tarefa_id
               AND (
                 t.criador_id = $4
                 OR EXISTS (
                   SELECT 1
                     FROM help001.tarefa_destinos td
                     JOIN help001.tarefa_atribuicoes ta
                       ON ta.destino_id = td.id
                    WHERE td.tarefa_id = t.id
                      AND ta.usuario_id = $4
                 )
               )
          )
       RETURNING tc.id, tc.texto, tc.concluido`,
      [tarefaId, itemId, concluido, req.usuarioAtual.id],
    );

    if (!rows.length) {
      // Pode ser ausência de acesso, item inexistente ou valor já salvo.
      // Verificamos o último caso sem revelar itens de outras tarefas.
      const atual = await client.query(
        `SELECT tc.id, tc.texto, tc.concluido
           FROM help001.tarefa_checklist tc
           JOIN help001.tarefas t ON t.id = tc.tarefa_id
          WHERE tc.id = $2
            AND tc.tarefa_id = $1
            AND (
              t.criador_id = $3
              OR EXISTS (
                SELECT 1
                  FROM help001.tarefa_destinos td
                  JOIN help001.tarefa_atribuicoes ta
                    ON ta.destino_id = td.id
                 WHERE td.tarefa_id = t.id
                   AND ta.usuario_id = $3
              )
            )`,
        [tarefaId, itemId, req.usuarioAtual.id],
      );

      await client.query("COMMIT");

      if (!atual.rows.length) {
        return res.status(404).json({ erro: "Item não encontrado." });
      }

      return res.json({ item: atual.rows[0], alterado: false });
    }

    const item = rows[0];
    const detalhes = `${concluido ? "Concluiu" : "Reabriu"} o item: ${item.texto}`;

    const historicoResult = await client.query(
      `INSERT INTO help001.tarefa_historico
         (tarefa_id, autor_id, acao, detalhes)
       VALUES ($1, $2, $3, $4)
       RETURNING id, acao, detalhes, criado_em`,
      [
        tarefaId,
        req.usuarioAtual.id,
        concluido ? "CHECKLIST_CONCLUIDO" : "CHECKLIST_REABERTO",
        detalhes,
      ],
    );

    await client.query("COMMIT");

    return res.json({
      item,
      alterado: true,
      evento: historicoResult.rows[0],
    });
  } catch (erro) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    next(erro);
  } finally {
    client?.release();
  }
});

// PATCH /api/tarefas/:id/atribuicoes/:atribuicaoId/status
//   { "status": "EM_ANDAMENTO" | "CONCLUIDA", "escopo": "MINHA" | "TODOS" }
// escopo TODOS (só ao concluir): finaliza a tarefa para todos os responsáveis.
// As partes em aberto dos outros ficam concluídas, e o histórico diz quem
// finalizou para todos (usado quando qualquer um dos atribuídos pode resolver).
router.patch(
  "/:id/atribuicoes/:atribuicaoId/status",
  async (req, res, next) => {
    const tarefaId = idValido(req.params.id);
    const atribuicaoId = idValido(req.params.atribuicaoId);
    const novoStatus = req.body?.status;
    const escopo = req.body?.escopo ?? "MINHA";

    if (
      !tarefaId ||
      !atribuicaoId ||
      !["EM_ANDAMENTO", "CONCLUIDA"].includes(novoStatus) ||
      !["MINHA", "TODOS"].includes(escopo) ||
      (escopo === "TODOS" && novoStatus !== "CONCLUIDA")
    ) {
      return res.status(400).json({ erro: "Dados da atribuição inválidos." });
    }

    let client;

    try {
      client = await pool.connect();
      await client.query("BEGIN");

      // Serializa alterações das atribuições da mesma tarefa.
      const tarefaResult = await client.query(
        `SELECT id, status, criador_id, titulo
         FROM help001.tarefas
        WHERE id = $1
        FOR UPDATE`,
        [tarefaId],
      );

      if (!tarefaResult.rows.length) {
        await client.query("ROLLBACK");
        return res.status(404).json({ erro: "Atribuição não encontrada." });
      }

      const atribuicaoResult = await client.query(
        `SELECT ta.id, ta.status
         FROM help001.tarefa_atribuicoes ta
         JOIN help001.tarefa_destinos td ON td.id = ta.destino_id
        WHERE td.tarefa_id = $1
          AND ta.id = $2
          AND ta.usuario_id = $3
        FOR UPDATE OF ta`,
        [tarefaId, atribuicaoId, req.usuarioAtual.id],
      );

      const atribuicao = atribuicaoResult.rows[0];

      if (!atribuicao) {
        await client.query("ROLLBACK");
        return res.status(404).json({ erro: "Atribuição não encontrada." });
      }

      if (
        tarefaResult.rows[0].status === "CANCELADA" ||
        atribuicao.status === "CANCELADA"
      ) {
        await client.query("ROLLBACK");
        return res.status(409).json({ erro: "Esta atribuição foi cancelada." });
      }

      if (atribuicao.status === novoStatus) {
        await client.query("COMMIT");
        return res.json({
          atribuicao_id: atribuicao.id,
          status_atribuicao: atribuicao.status,
          status_tarefa: tarefaResult.rows[0].status,
          alterado: false,
        });
      }

      const transicaoValida =
        (atribuicao.status === "PENDENTE" && novoStatus === "EM_ANDAMENTO") ||
        (atribuicao.status === "EM_ANDAMENTO" && novoStatus === "CONCLUIDA");

      if (!transicaoValida) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          erro: "Inicie a atribuição antes de finalizá-la; uma atribuição concluída não pode ser reaberta por esta ação.",
        });
      }

      await client.query(
        `UPDATE help001.tarefa_atribuicoes
      SET status = $2::varchar(20),
          aberta_em = CASE
            WHEN $2::varchar(20) = 'EM_ANDAMENTO' THEN COALESCE(aberta_em, now())
            ELSE aberta_em
          END,
          concluida_em = CASE
            WHEN $2::varchar(20) = 'CONCLUIDA' THEN now()
            ELSE concluida_em
          END
    WHERE id = $1`,
        [atribuicaoId, novoStatus],
      );

      // Finalizar para todos: fecha as partes em aberto dos demais.
      let finalizadosPorMim = [];
      if (escopo === "TODOS") {
        finalizadosPorMim = (await client.query(
          `UPDATE help001.tarefa_atribuicoes ta
              SET status = 'CONCLUIDA', concluida_em = now()
             FROM help001.tarefa_destinos td
            WHERE td.id = ta.destino_id
              AND td.tarefa_id = $1
              AND ta.id <> $2
              AND ta.status IN ('PENDENTE', 'EM_ANDAMENTO')
          RETURNING ta.usuario_id`,
          [tarefaId, atribuicaoId],
        )).rows.map((linha) => Number(linha.usuario_id));
      }

      const pendentesResult = await client.query(
        `SELECT
         -- Encaminhada não conta: quem recebeu tem a própria atribuição.
         COUNT(*) FILTER (
           WHERE ta.status IN ('PENDENTE', 'EM_ANDAMENTO')
         ) AS pendentes,
         COUNT(*) FILTER (
           WHERE ta.status = 'CONCLUIDA'
         ) AS concluidas
       FROM help001.tarefa_atribuicoes ta
       JOIN help001.tarefa_destinos td ON td.id = ta.destino_id
       WHERE td.tarefa_id = $1`,
        [tarefaId],
      );

      const { pendentes, concluidas } = pendentesResult.rows[0];
      const tarefaConcluida = Number(pendentes) === 0 && Number(concluidas) > 0;
      const statusTarefa = tarefaConcluida ? "CONCLUIDA" : "EM_ANDAMENTO";

      await client.query(
        `UPDATE help001.tarefas
      SET status = $2::varchar(20),
          concluido_em = CASE
            WHEN $2::varchar(20) = 'CONCLUIDA' THEN now()
            ELSE NULL
          END,
          concluido_por = CASE
            WHEN $2::varchar(20) = 'CONCLUIDA' THEN $3::bigint
            ELSE NULL
          END
    WHERE id = $1`,
        [tarefaId, statusTarefa, req.usuarioAtual.id],
      );

      const acao =
        novoStatus === "CONCLUIDA"
          ? "ATRIBUICAO_CONCLUIDA"
          : "ATRIBUICAO_INICIADA";

      const detalhes =
        novoStatus !== "CONCLUIDA"
          ? "Iniciou sua atribuição."
          : finalizadosPorMim.length
            ? `Finalizou a tarefa para todos (${finalizadosPorMim.length + 1} responsáveis).`
            : escopo === "TODOS"
              ? "Finalizou a tarefa para todos."
              : "Finalizou sua parte.";

      const historicoResult = await client.query(
        `INSERT INTO help001.tarefa_historico
         (tarefa_id, autor_id, atribuicao_id, acao, detalhes)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, acao, detalhes, criado_em`,
        [tarefaId, req.usuarioAtual.id, atribuicaoId, acao, detalhes],
      );

      await client.query("COMMIT");

      // Série "ao concluir": a próxima ocorrência sai logo após a conclusão.
      if (statusTarefa === "CONCLUIDA") {
        setImmediate(() => recorrencia.gerarPendentes());
      }

      // O criador acompanha o andamento sem precisar recarregar a tela.
      sse.enviar([tarefaResult.rows[0].criador_id], "tarefa-atualizada", {
        tarefa_id: tarefaId,
        status_tarefa: statusTarefa,
      });

      // Quem teve a parte finalizada por outra pessoa fica sabendo.
      if (finalizadosPorMim.length) {
        avisar(finalizadosPorMim.filter((id) => id !== req.usuarioAtual.id), "tarefa-concluida",
          { tarefa_id: tarefaId, titulo: tarefaResult.rows[0].titulo, autor: req.usuarioAtual.nome },
          {
            tipo: TIPO.TAREFA_CONCLUIDA,
            tarefa_id: tarefaId,
            mensagem: `#${tarefaId} — ${tarefaResult.rows[0].titulo}: finalizada para todos por ${req.usuarioAtual.nome}.`,
          });
      }

      // Quando a tarefa inteira termina, quem criou fica sabendo pelo sino.
      if (statusTarefa === "CONCLUIDA" &&
          tarefaResult.rows[0].criador_id !== req.usuarioAtual.id) {
        avisar([tarefaResult.rows[0].criador_id], "tarefa-concluida",
          { tarefa_id: tarefaId, titulo: tarefaResult.rows[0].titulo, autor: req.usuarioAtual.nome },
          {
            tipo: TIPO.TAREFA_CONCLUIDA,
            tarefa_id: tarefaId,
            mensagem: `#${tarefaId} — ${tarefaResult.rows[0].titulo}: concluída por ${req.usuarioAtual.nome}.`,
          });
      }

      return res.json({
        atribuicao_id: atribuicaoId,
        status_atribuicao: novoStatus,
        status_tarefa: statusTarefa,
        alterado: true,
        finalizados_junto: finalizadosPorMim.length,
        evento: historicoResult.rows[0],
      });
    } catch (erro) {
      if (client) await client.query("ROLLBACK").catch(() => {});
      next(erro);
    } finally {
      client?.release();
    }
  },
);

router.post("/", async (req, res, next) => {
  const titulo =
    typeof req.body?.titulo === "string" ? req.body.titulo.trim() : "";

  const descricao =
    typeof req.body?.descricao === "string" ? req.body.descricao.trim() : "";

  const prioridade = req.body?.prioridade || "NORMAL";
  const dataInicio = dataValida(req.body?.data_inicio);
  const vencimento = dataValida(req.body?.vencimento);
  const destinos = req.body?.destinos;
  // Checklist: cada item é um texto ou { texto, grupo } (grupo = nome da checklist).
  const checklistBruto = req.body?.checklist ?? [];
  const checklist = Array.isArray(checklistBruto)
    ? checklistBruto.map(itemChecklist)
    : null;
  const checklistValido =
    Array.isArray(checklist) &&
    checklist.length <= 100 &&
    checklist.every(Boolean);

  if (
    !titulo ||
    titulo.length > 180 ||
    descricao.length > 20000 ||
    !["NORMAL", "URGENTE"].includes(prioridade) ||
    dataInicio === false ||
    vencimento === false ||
    (dataInicio && vencimento && vencimento < dataInicio) ||
    !Array.isArray(destinos) ||
    destinos.length < 1 ||
    destinos.length > 20 ||
    !checklistValido
  ) {
    return res.status(400).json({
      erro: "Confira os dados da tarefa.",
    });
  }

  // Recorrência opcional. A data base é a data inicial, ou o vencimento,
  // ou hoje; é a partir dela que as próximas ocorrências são calculadas.
  const hoje = new Date().toLocaleDateString("sv-SE", { timeZone: recorrencia.FUSO });
  const baseRecorrencia = dataInicio || vencimento || hoje;
  const { dados: dadosRecorrencia, erro: erroRecorrencia } =
    recorrencia.validarRecorrencia(req.body?.recorrencia, baseRecorrencia);

  if (erroRecorrencia) {
    return res.status(400).json({ erro: erroRecorrencia });
  }

  let client;

  try {
    client = await pool.connect();
    await client.query("BEGIN");

    const destinosValidados = [];

    for (const destino of destinos) {
      destinosValidados.push(await validarDestino(client, destino));
    }

    // Escapa a descrição em texto simples antes de gravá-la em descricao_html.
    const descricaoSegura = descricao
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;")
      .replaceAll("\n", "<br>");

    const tarefaResult = await client.query(
      `INSERT INTO help001.tarefas
         (titulo, descricao_html, criador_id, empresa_origem_id,
          prioridade, data_inicio, vencimento)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        titulo,
        descricaoSegura,
        req.usuarioAtual.id,
        req.usuarioAtual.empresa_id,
        prioridade,
        dataInicio,
        vencimento,
      ],
    );

    const tarefaId = tarefaResult.rows[0].id;

    for (const destino of destinosValidados) {
      const destinoResult = await client.query(
        `INSERT INTO help001.tarefa_destinos
           (tarefa_id, setor_id, assunto_id, assunto_livre)
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [tarefaId, destino.setorId, destino.assuntoId, destino.assuntoLivre],
      );

      for (const usuarioId of destino.usuarioIds) {
        await client.query(
          `INSERT INTO help001.tarefa_atribuicoes
             (destino_id, usuario_id)
           VALUES ($1, $2)`,
          [destinoResult.rows[0].id, usuarioId],
        );
      }
    }

    // Grava o checklist na mesma transação da tarefa.
    for (const [ordem, item] of checklist.entries()) {
      await client.query(
        `INSERT INTO help001.tarefa_checklist
           (tarefa_id, texto, ordem, grupo, criado_por)
         VALUES ($1, $2, $3, $4, $5)`,
        [tarefaId, item.texto, ordem, item.grupo, req.usuarioAtual.id],
      );
    }

    await client.query(
      `INSERT INTO help001.tarefa_historico
         (tarefa_id, autor_id, acao, detalhes)
       VALUES ($1, $2, 'CRIADA', 'Tarefa criada e atribuída')`,
      [tarefaId, req.usuarioAtual.id],
    );

    if (dadosRecorrencia) {
      await recorrencia.gravarRecorrencia(client, tarefaId, baseRecorrencia, dadosRecorrencia);
    }

    await client.query("COMMIT");

    // Avisa os responsáveis que estão com o app aberto.
    // Avisa os responsáveis: na hora (quem está com o app aberto) e no sino.
    avisar(
      destinosValidados.flatMap((destino) => destino.usuarioIds)
        .filter((id) => id !== req.usuarioAtual.id),
      prioridade === "URGENTE" ? "urgente-nova" : "tarefa-nova",
      { tarefa_id: tarefaId, titulo, prioridade, autor: req.usuarioAtual.nome },
      {
        tipo: prioridade === "URGENTE" ? TIPO.URGENTE_NOVA : TIPO.TAREFA_NOVA,
        tarefa_id: tarefaId,
        mensagem: `#${tarefaId} — ${titulo} (de ${req.usuarioAtual.nome})`,
      },
    );

    return res.status(201).json({
      id: tarefaId,
      mensagem: "Tarefa criada com sucesso.",
    });
  } catch (erro) {
    if (client) {
      await client.query("ROLLBACK").catch(() => {});
    }

    if (erro.httpStatus) {
      return res.status(erro.httpStatus).json({
        erro: erro.message,
      });
    }

    return next(erro);
  } finally {
    client?.release();
  }
});

// ---------------------------------------------------------------------------
// Ações sobre uma tarefa (detalhe, quadro e caixa de entrada)
// ---------------------------------------------------------------------------

function erroHttp(status, mensagem) {
  return Object.assign(new Error(mensagem), { httpStatus: status });
}

// Executa fn(client) dentro de BEGIN/COMMIT, com ROLLBACK em qualquer erro.
async function emTransacao(fn) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const resultado = await fn(client);
    await client.query("COMMIT");
    return resultado;
  } catch (erro) {
    await client.query("ROLLBACK").catch(() => {});
    throw erro;
  } finally {
    client.release();
  }
}

function tratarErro(erro, res, next) {
  if (erro.httpStatus) {
    return res.status(erro.httpStatus).json({ erro: erro.message });
  }
  return next(erro);
}

function diaBr(data) {
  return data ? data.split("-").reverse().join("/") : "sem data";
}

// Criador e responsáveis ativos, para os avisos em tempo real.
// Quem pode ser mencionado com @ numa tarefa: quem criou, quem recebeu
// (inclusive quem repassou) e os gestores dos setores de destino. Só ativos.
async function pessoasMencionaveis(db, tarefaId) {
  const { rows } = await db.query(
    `SELECT DISTINCT u.id, u.nome, s.nome AS setor
       FROM help001.usuarios u
       JOIN help001.setores s ON s.id = u.setor_id
       JOIN help001.usuario_acesso acesso ON acesso.usuario_id = u.id
      WHERE u.ativo
        AND (
          u.id = (SELECT criador_id FROM help001.tarefas WHERE id = $1)
          OR u.id IN (SELECT ta.usuario_id
                        FROM help001.tarefa_destinos td
                        JOIN help001.tarefa_atribuicoes ta ON ta.destino_id = td.id
                       WHERE td.tarefa_id = $1 AND ta.status <> 'CANCELADA')
          OR (acesso.eh_gestor AND u.setor_id IN (
                SELECT setor_id FROM help001.tarefa_destinos WHERE tarefa_id = $1))
          OR acesso.ve_todos_setores
        )
      ORDER BY u.nome`,
    [tarefaId],
  );
  return rows.map((linha) => ({ ...linha, id: Number(linha.id) }));
}

// Item de checklist vindo do navegador: "texto" ou { texto, grupo }.
// Devolve { texto, grupo } limpo, ou null se for inválido.
function itemChecklist(entrada) {
  const texto = typeof entrada === "string" ? entrada : entrada?.texto;
  const grupoBruto = typeof entrada === "object" && entrada ? entrada.grupo : null;
  if (typeof texto !== "string") return null;
  const limpo = texto.trim();
  if (!limpo || limpo.length > 255) return null;
  if (grupoBruto != null && typeof grupoBruto !== "string") return null;
  const grupo = (grupoBruto ?? "").trim();
  if (grupo.length > 80) return null;
  return { texto: limpo, grupo: grupo || null };
}

async function envolvidos(db, tarefaId) {
  const { rows } = await db.query(
    `SELECT t.criador_id, t.titulo, t.prioridade,
            COALESCE(array_agg(DISTINCT ta.usuario_id)
              FILTER (WHERE ta.status IN ('PENDENTE', 'EM_ANDAMENTO', 'CONCLUIDA')),
              '{}') AS responsaveis
       FROM help001.tarefas t
       LEFT JOIN help001.tarefa_destinos td ON td.tarefa_id = t.id
       LEFT JOIN help001.tarefa_atribuicoes ta ON ta.destino_id = td.id
      WHERE t.id = $1
      GROUP BY t.id`,
    [tarefaId],
  );
  const linha = rows[0];
  if (!linha) return null;
  return {
    ...linha,
    todos: [linha.criador_id, ...linha.responsaveis.map(Number)],
  };
}

async function exigirTarefaVisivel(db, tarefaId, usuario) {
  if (!tarefaId) throw erroHttp(400, "ID de tarefa inválido.");
  if (!(await podeVerTarefa(db, tarefaId, usuario))) {
    throw erroHttp(404, "Tarefa não encontrada.");
  }
}

// POST /api/tarefas/:id/abrir
// Chamado ao abrir o detalhe: marca como lida e, na primeira abertura de
// cada atribuição minha, grava aberta_em. Em tarefa urgente, é aqui que o
// relógio de 5 minutos começa.
router.post("/:id/abrir", async (req, res, next) => {
  const tarefaId = idValido(req.params.id);
  const usuario = req.usuarioAtual;

  try {
    await exigirTarefaVisivel(pool, tarefaId, usuario);

    const abertas = await emTransacao(async (client) => {
      await client.query(
        `INSERT INTO help001.tarefa_leituras (tarefa_id, usuario_id)
         VALUES ($1, $2)
         ON CONFLICT (tarefa_id, usuario_id) DO UPDATE SET lida_em = now()`,
        [tarefaId, usuario.id],
      );

      const { rows } = await client.query(
        `UPDATE help001.tarefa_atribuicoes ta
            SET aberta_em = now()
           FROM help001.tarefa_destinos td
          WHERE td.id = ta.destino_id
            AND td.tarefa_id = $1
            AND ta.usuario_id = $2
            AND ta.aberta_em IS NULL
            AND ta.status IN ('PENDENTE', 'EM_ANDAMENTO')
          RETURNING ta.id, ta.aberta_em`,
        [tarefaId, usuario.id],
      );

      for (const atribuicao of rows) {
        await client.query(
          `INSERT INTO help001.tarefa_historico
             (tarefa_id, autor_id, atribuicao_id, acao, detalhes)
           VALUES ($1, $2, $3, 'ATRIBUICAO_ABERTA', 'Abriu a tarefa pela primeira vez.')`,
          [tarefaId, usuario.id, atribuicao.id],
        );
      }

      return rows;
    });

    res.json({ abertas });
  } catch (erro) {
    tratarErro(erro, res, next);
  }
});

// PATCH /api/tarefas/:id/atribuicoes/:atribuicaoId/planejamento
// Corpo: { "planejado_para": "2026-11-12" } ou { "planejado_para": null }
// Muda só o planejamento de quem recebeu; o vencimento do criador não muda.
router.patch("/:id/atribuicoes/:atribuicaoId/planejamento", async (req, res, next) => {
  const tarefaId = idValido(req.params.id);
  const atribuicaoId = idValido(req.params.atribuicaoId);
  const valor = req.body?.planejado_para;
  const novaData = valor === null ? null : dataValida(valor);
  const usuario = req.usuarioAtual;

  if (!tarefaId || !atribuicaoId || novaData === false ||
      (valor !== null && novaData === null)) {
    return res.status(400).json({ erro: "Informe uma data válida (AAAA-MM-DD)." });
  }

  try {
    const resultado = await emTransacao(async (client) => {
      const { rows } = await client.query(
        `SELECT ta.id, ta.status,
                to_char(ta.planejado_para, 'YYYY-MM-DD') AS antigo,
                t.criador_id
           FROM help001.tarefa_atribuicoes ta
           JOIN help001.tarefa_destinos td ON td.id = ta.destino_id
           JOIN help001.tarefas t ON t.id = td.tarefa_id
          WHERE td.tarefa_id = $1 AND ta.id = $2 AND ta.usuario_id = $3
          FOR UPDATE OF ta`,
        [tarefaId, atribuicaoId, usuario.id],
      );

      const atribuicao = rows[0];
      if (!atribuicao) throw erroHttp(404, "Atribuição não encontrada.");
      if (!["PENDENTE", "EM_ANDAMENTO"].includes(atribuicao.status)) {
        throw erroHttp(409, "Só dá para replanejar uma atribuição em aberto.");
      }
      if (atribuicao.antigo === novaData) {
        return { alterado: false, planejado_para: novaData };
      }

      await client.query(
        `UPDATE help001.tarefa_atribuicoes SET planejado_para = $2 WHERE id = $1`,
        [atribuicaoId, novaData],
      );

      const evento = await client.query(
        `INSERT INTO help001.tarefa_historico
           (tarefa_id, autor_id, atribuicao_id, acao, detalhes)
         VALUES ($1, $2, $3, 'PLANEJAMENTO_ALTERADO', $4)
         RETURNING id, acao, detalhes, criado_em`,
        [
          tarefaId, usuario.id, atribuicaoId,
          `Planejamento de ${usuario.nome} mudou de ${diaBr(atribuicao.antigo)} para ${diaBr(novaData)}.`,
        ],
      );

      return {
        alterado: true,
        planejado_para: novaData,
        evento: evento.rows[0],
        criador_id: atribuicao.criador_id,
      };
    });

    if (resultado.alterado && resultado.criador_id !== usuario.id) {
      sse.enviar([resultado.criador_id], "tarefa-atualizada", { tarefa_id: tarefaId });
    }

    const { criador_id: _criador, ...resposta } = resultado;
    res.json(resposta);
  } catch (erro) {
    tratarErro(erro, res, next);
  }
});

// POST /api/tarefas/:id/mensagens  { "texto": "..." }
// GET /api/tarefas/:id/mencionaveis — lista para o "@" da caixa de resposta.
router.get("/:id/mencionaveis", async (req, res, next) => {
  const tarefaId = idValido(req.params.id);
  try {
    await exigirTarefaVisivel(pool, tarefaId, req.usuarioAtual);
    const pessoas = await pessoasMencionaveis(pool, tarefaId);
    res.json({
      pessoas: pessoas.filter((p) => p.id !== req.usuarioAtual.id),
      eu: { id: req.usuarioAtual.id, nome: req.usuarioAtual.nome },
    });
  } catch (erro) {
    tratarErro(erro, res, next);
  }
});

// Botão Responder no detalhe.
router.post("/:id/mensagens", async (req, res, next) => {
  const tarefaId = idValido(req.params.id);
  const texto = typeof req.body?.texto === "string" ? req.body.texto.trim() : "";
  const usuario = req.usuarioAtual;

  if (!texto || texto.length > 5000) {
    return res.status(400).json({ erro: "Escreva uma resposta de até 5.000 caracteres." });
  }

  try {
    await exigirTarefaVisivel(pool, tarefaId, usuario);
    const quem = await envolvidos(pool, tarefaId);

    const { rows } = await pool.query(
      `INSERT INTO help001.tarefa_mensagens (tarefa_id, autor_id, texto)
       SELECT $1, $2, $3
        WHERE EXISTS (SELECT 1 FROM help001.tarefas
                       WHERE id = $1 AND status <> 'CANCELADA')
       RETURNING id, texto, criado_em, autor_id`,
      [tarefaId, usuario.id, texto],
    );

    if (!rows.length) throw erroHttp(409, "Esta tarefa foi cancelada.");

    // @menções: só valem para quem participa da tarefa e cujo nome aparece
    // no texto como "@Nome Completo". Quem foi mencionado recebe o aviso de
    // menção (no lugar do aviso comum de resposta).
    const pedidas = Array.isArray(req.body?.mencoes) ? req.body.mencoes.map(Number) : [];
    let mencionados = [];
    if (pedidas.length) {
      const textoMinusculo = texto.toLocaleLowerCase("pt-BR");
      mencionados = (await pessoasMencionaveis(pool, tarefaId))
        .filter((p) => pedidas.includes(p.id) && p.id !== usuario.id)
        .filter((p) => textoMinusculo.includes(`@${p.nome.toLocaleLowerCase("pt-BR")}`))
        .map((p) => p.id);
    }

    avisar(
      mencionados,
      "tarefa-mencao",
      { tarefa_id: tarefaId, titulo: quem.titulo, autor: usuario.nome },
      {
        tipo: TIPO.MENCAO,
        tarefa_id: tarefaId,
        mensagem: `${usuario.nome} mencionou você em #${tarefaId} — ${quem.titulo}: "${texto.slice(0, 140)}${texto.length > 140 ? "…" : ""}"`,
      },
    );

    avisar(
      quem.todos.filter((id) => id !== usuario.id && !mencionados.includes(id)),
      "tarefa-mensagem",
      { tarefa_id: tarefaId, titulo: quem.titulo, autor: usuario.nome },
      {
        tipo: TIPO.MENSAGEM,
        tarefa_id: tarefaId,
        mensagem: `${usuario.nome} respondeu em #${tarefaId} — ${quem.titulo}`,
      },
    );

    res.status(201).json({
      mensagem: { ...rows[0], autor: usuario.nome },
      mencionados,
    });
  } catch (erro) {
    tratarErro(erro, res, next);
  }
});

// DELETE /api/tarefas/:id/checklist/:itemId          — exclui um item
// DELETE /api/tarefas/:id/checklist?grupo=Nome         — exclui a checklist inteira
// Só quem criou o item pode excluí-lo; a checklist inteira, só se todos os
// itens dela forem dessa pessoa. Fica registrado no histórico.
async function excluirChecklist(req, res, next) {
  const tarefaId = idValido(req.params.id);
  const itemId = req.params.itemId ? idValido(req.params.itemId) : null;
  const grupo = typeof req.query.grupo === "string" ? req.query.grupo.trim() : "";
  const usuario = req.usuarioAtual;

  if (!tarefaId || (req.params.itemId && !itemId) || (!itemId && !grupo)) {
    return res.status(400).json({ erro: "Informe o item ou a checklist a excluir." });
  }

  try {
    await exigirTarefaVisivel(pool, tarefaId, usuario);

    const resultado = await emTransacao(async (client) => {
      const tarefa = await client.query(
        `SELECT status FROM help001.tarefas WHERE id = $1 FOR UPDATE`,
        [tarefaId],
      );
      if (tarefa.rows[0].status === "CANCELADA") {
        throw erroHttp(409, "Esta tarefa foi cancelada.");
      }

      const itens = (await client.query(
        `SELECT id, texto, grupo, criado_por
           FROM help001.tarefa_checklist
          WHERE tarefa_id = $1
            AND (($2::bigint IS NOT NULL AND id = $2) OR ($2::bigint IS NULL AND grupo = $3))
          FOR UPDATE`,
        [tarefaId, itemId, grupo],
      )).rows;

      if (!itens.length) throw erroHttp(404, "Item não encontrado.");
      if (itens.some((item) => Number(item.criado_por) !== usuario.id)) {
        throw erroHttp(403, itemId
          ? "Só quem criou este item pode excluí-lo."
          : "Só dá para excluir a checklist inteira se todos os itens forem seus.");
      }

      await client.query(
        `DELETE FROM help001.tarefa_checklist WHERE id = ANY($1::bigint[])`,
        [itens.map((item) => item.id)],
      );

      const detalhes = itemId
        ? (itens[0].grupo
            ? `Excluiu o item "${itens[0].texto}" de ${itens[0].grupo}`
            : `Excluiu o item: ${itens[0].texto}`)
        : `Excluiu a checklist ${grupo} (${itens.length} ${itens.length === 1 ? "item" : "itens"})`;

      const evento = await client.query(
        `INSERT INTO help001.tarefa_historico (tarefa_id, autor_id, acao, detalhes)
         VALUES ($1, $2, 'CHECKLIST_EXCLUIDO', $3)
         RETURNING id, acao, detalhes, criado_em`,
        [tarefaId, usuario.id, detalhes],
      );

      return { excluidos: itens.length, evento: evento.rows[0] };
    });

    res.json(resultado);
  } catch (erro) {
    tratarErro(erro, res, next);
  }
}
router.delete("/:id/checklist/:itemId", excluirChecklist);
router.delete("/:id/checklist", excluirChecklist);

// POST /api/tarefas/:id/checklist  { "texto": "..." }
// Botão "Adicionar +" do checklist no detalhe.
router.post("/:id/checklist", async (req, res, next) => {
  const tarefaId = idValido(req.params.id);
  const novo = itemChecklist(req.body ?? {});
  const usuario = req.usuarioAtual;

  if (!novo) {
    return res.status(400).json({
      erro: "O item precisa ter entre 1 e 255 caracteres (e o nome da checklist até 80).",
    });
  }
  const { texto, grupo } = novo;

  try {
    await exigirTarefaVisivel(pool, tarefaId, usuario);

    const resultado = await emTransacao(async (client) => {
      const tarefa = await client.query(
        `SELECT status FROM help001.tarefas WHERE id = $1 FOR UPDATE`,
        [tarefaId],
      );
      if (tarefa.rows[0].status === "CANCELADA") {
        throw erroHttp(409, "Esta tarefa foi cancelada.");
      }

      const contagem = await client.query(
        `SELECT COUNT(*) AS total, COALESCE(max(ordem) + 1, 0) AS proxima
           FROM help001.tarefa_checklist WHERE tarefa_id = $1`,
        [tarefaId],
      );
      if (Number(contagem.rows[0].total) >= 100) {
        throw erroHttp(409, "O checklist já tem 100 itens.");
      }

      const item = await client.query(
        `INSERT INTO help001.tarefa_checklist (tarefa_id, texto, ordem, grupo, criado_por)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, texto, concluido, ordem, grupo, true AS pode_excluir`,
        [tarefaId, texto, contagem.rows[0].proxima, grupo, usuario.id],
      );

      const evento = await client.query(
        `INSERT INTO help001.tarefa_historico (tarefa_id, autor_id, acao, detalhes)
         VALUES ($1, $2, 'CHECKLIST_ADICIONADO', $3)
         RETURNING id, acao, detalhes, criado_em`,
        [tarefaId, usuario.id, grupo
          ? `Adicionou o item "${texto}" em ${grupo}`
          : `Adicionou o item: ${texto}`],
      );

      return { item: item.rows[0], evento: evento.rows[0] };
    });

    res.status(201).json(resultado);
  } catch (erro) {
    tratarErro(erro, res, next);
  }
});

// POST /api/tarefas/:id/encaminhar
// Corpo: { "atribuicao_id": 12, "usuario_id": 7, "motivo": "opcional" }
// A atribuição atual vira ENCAMINHADA e o novo responsável recebe uma
// atribuição PENDENTE no mesmo destino, com as mesmas regras da criação.
router.post("/:id/encaminhar", async (req, res, next) => {
  const tarefaId = idValido(req.params.id);
  const atribuicaoId = idValido(req.body?.atribuicao_id);
  const novoUsuarioId = idValido(req.body?.usuario_id);
  const motivo = typeof req.body?.motivo === "string" ? req.body.motivo.trim() : "";
  const usuario = req.usuarioAtual;

  if (!tarefaId || !atribuicaoId || !novoUsuarioId || motivo.length > 500) {
    return res.status(400).json({ erro: "Escolha o novo responsável." });
  }

  try {
    const resultado = await emTransacao(async (client) => {
      const tarefaResult = await client.query(
        `SELECT id, status, criador_id, titulo, prioridade
           FROM help001.tarefas WHERE id = $1 FOR UPDATE`,
        [tarefaId],
      );
      const tarefa = tarefaResult.rows[0];
      if (!tarefa || !(await podeVerTarefa(client, tarefaId, usuario))) {
        throw erroHttp(404, "Tarefa não encontrada.");
      }
      if (tarefa.status === "CANCELADA") {
        throw erroHttp(409, "Esta tarefa foi cancelada.");
      }

      const atual = await client.query(
        `SELECT ta.id, ta.status, ta.usuario_id, u.nome,
                td.id AS destino_id, td.setor_id, td.assunto_id
           FROM help001.tarefa_atribuicoes ta
           JOIN help001.tarefa_destinos td ON td.id = ta.destino_id
           JOIN help001.usuarios u ON u.id = ta.usuario_id
          WHERE td.tarefa_id = $1 AND ta.id = $2
          FOR UPDATE OF ta`,
        [tarefaId, atribuicaoId],
      );
      const atribuicao = atual.rows[0];
      if (!atribuicao) throw erroHttp(404, "Atribuição não encontrada.");
      if (!podeEncaminhar(usuario, atribuicao)) {
        throw erroHttp(403, "Você não pode encaminhar esta atribuição.");
      }
      if (atribuicao.usuario_id === novoUsuarioId) {
        throw erroHttp(400, "Escolha outra pessoa.");
      }

      const novoResult = await client.query(
        `SELECT u.id, u.nome, u.setor_id, u.perfil_id,
                p.recebe_qualquer_assunto AS coringa,
                (p.eh_gestor OR p.ve_todos_setores) AS gestor
           FROM help001.usuarios u
           JOIN help001.usuario_acesso p ON p.usuario_id = u.id
          WHERE u.id = $1 AND u.ativo = true
          FOR SHARE OF u`,
        [novoUsuarioId],
      );
      const novo = novoResult.rows[0];
      if (!novo || (novo.setor_id !== atribuicao.setor_id && !novo.coringa)) {
        throw erroHttp(400, "O novo responsável precisa ser um usuário ativo do mesmo setor.");
      }

      if (atribuicao.assunto_id && !novo.coringa) {
        const assunto = (await client.query(
          `SELECT somente_gestor, permite_responsavel_livre
             FROM help001.assuntos WHERE id = $1`,
          [atribuicao.assunto_id],
        )).rows[0];

        if (assunto?.somente_gestor && !novo.gestor) {
          throw erroHttp(400, "Este assunto só pode ser atribuído a gestores.");
        }

        if (assunto && !assunto.permite_responsavel_livre) {
          const vinculo = await client.query(
            `SELECT 1 FROM help001.assunto_responsaveis
              WHERE assunto_id = $1 AND usuario_id = $2`,
            [atribuicao.assunto_id, novo.id],
          );
          if (!vinculo.rows.length) {
            throw erroHttp(400, "Esta pessoa não está habilitada para este assunto.");
          }
        }
      }

      // A constraint atribuicao_unica permite uma linha por pessoa e destino.
      // Se a pessoa já recebeu e repassou antes, a linha antiga é reaberta.
      const existente = (await client.query(
        `SELECT id, status FROM help001.tarefa_atribuicoes
          WHERE destino_id = $1 AND usuario_id = $2
          FOR UPDATE`,
        [atribuicao.destino_id, novo.id],
      )).rows[0];

      if (existente && !["ENCAMINHADA", "CANCELADA"].includes(existente.status)) {
        throw erroHttp(409, `${novo.nome} já é responsável neste destino.`);
      }

      await client.query(
        `UPDATE help001.tarefa_atribuicoes SET status = 'ENCAMINHADA' WHERE id = $1`,
        [atribuicao.id],
      );

      let novaAtribuicaoId;
      if (existente) {
        await client.query(
          `UPDATE help001.tarefa_atribuicoes
              SET status = 'PENDENTE', atribuida_em = now(), aberta_em = NULL,
                  alerta_gestor_em = NULL, prazo_urgente_excedido_em = NULL,
                  planejado_para = NULL, concluida_em = NULL
            WHERE id = $1`,
          [existente.id],
        );
        novaAtribuicaoId = existente.id;
      } else {
        const inserida = await client.query(
          `INSERT INTO help001.tarefa_atribuicoes (destino_id, usuario_id)
           VALUES ($1, $2) RETURNING id`,
          [atribuicao.destino_id, novo.id],
        );
        novaAtribuicaoId = inserida.rows[0].id;
      }

      const detalhes =
        `Encaminhou de ${atribuicao.nome} para ${novo.nome}.` +
        (motivo ? ` Motivo: ${motivo}` : "");

      const evento = await client.query(
        `INSERT INTO help001.tarefa_historico
           (tarefa_id, autor_id, atribuicao_id, acao, detalhes)
         VALUES ($1, $2, $3, 'ENCAMINHADA', $4)
         RETURNING id, acao, detalhes, criado_em`,
        [tarefaId, usuario.id, novaAtribuicaoId, detalhes],
      );

      return { tarefa, atribuicao, novo, novaAtribuicaoId, evento: evento.rows[0] };
    });

    const { tarefa, atribuicao, novo } = resultado;

    avisar(
      [novo.id],
      tarefa.prioridade === "URGENTE" ? "urgente-nova" : "tarefa-nova",
      { tarefa_id: tarefaId, titulo: tarefa.titulo, prioridade: tarefa.prioridade, autor: usuario.nome },
      {
        tipo: tarefa.prioridade === "URGENTE" ? TIPO.URGENTE_NOVA : TIPO.TAREFA_NOVA,
        tarefa_id: tarefaId,
        mensagem: `#${tarefaId} — ${tarefa.titulo} (encaminhada por ${usuario.nome})`,
      },
    );
    sse.enviar(
      [tarefa.criador_id, atribuicao.usuario_id].filter((id) => id !== usuario.id),
      "tarefa-atualizada",
      { tarefa_id: tarefaId },
    );

    res.json({
      nova_atribuicao_id: resultado.novaAtribuicaoId,
      evento: resultado.evento,
    });
  } catch (erro) {
    tratarErro(erro, res, next);
  }
});

// Quem pode incluir mais pessoas numa tarefa em aberto: um responsável atual,
// quem criou, o administrador ou um perfil que enxerga todos os setores.
function podeAtribuir(tarefa, destinos, usuario) {
  if (["CANCELADA", "CONCLUIDA"].includes(tarefa.status)) return false;
  if (usuario.perfil_id === PERFIL.ADMINISTRADOR || usuario.ve_todos_setores === true) return true;
  if (Number(tarefa.criador_id) === Number(usuario.id)) return true;
  return destinos.some((d) => d.responsaveis.some((r) =>
    Number(r.usuario_id) === Number(usuario.id) &&
    ["PENDENTE", "EM_ANDAMENTO", "CONCLUIDA"].includes(r.status)));
}

// PATCH /api/tarefas/:id/titulo  { "titulo": "..." }
// Corrige o título (ex.: erro de digitação). Só quem criou ou o administrador.
router.patch("/:id/titulo", async (req, res, next) => {
  const tarefaId = idValido(req.params.id);
  const titulo = typeof req.body?.titulo === "string"
    ? req.body.titulo.replace(/\s+/g, " ").trim()
    : "";
  const usuario = req.usuarioAtual;

  if (!tarefaId) return res.status(400).json({ erro: "ID inválido." });
  if (!titulo || titulo.length > 180) {
    return res.status(400).json({ erro: "Informe um título de até 180 caracteres." });
  }

  try {
    const resultado = await emTransacao(async (client) => {
      const tarefa = (await client.query(
        `SELECT id, titulo, status, criador_id FROM help001.tarefas WHERE id = $1 FOR UPDATE`,
        [tarefaId],
      )).rows[0];
      if (!tarefa || !(await podeVerTarefa(client, tarefaId, usuario))) {
        throw erroHttp(404, "Tarefa não encontrada.");
      }
      if (Number(tarefa.criador_id) !== Number(usuario.id) &&
          usuario.perfil_id !== PERFIL.ADMINISTRADOR) {
        throw erroHttp(403, "Só quem criou a tarefa pode alterar o título.");
      }
      if (tarefa.status === "CANCELADA") throw erroHttp(409, "Esta tarefa foi cancelada.");
      if (tarefa.titulo === titulo) return { alterado: false, titulo };

      await client.query(`UPDATE help001.tarefas SET titulo = $2 WHERE id = $1`, [tarefaId, titulo]);
      const evento = (await client.query(
        `INSERT INTO help001.tarefa_historico (tarefa_id, autor_id, acao, detalhes)
         VALUES ($1, $2, 'TITULO_ALTERADO', $3)
         RETURNING id, acao, detalhes, criado_em`,
        [tarefaId, usuario.id, `Alterou o título de "${tarefa.titulo}" para "${titulo}".`.slice(0, 1000)],
      )).rows[0];
      return { alterado: true, titulo, evento };
    });

    if (resultado.alterado) {
      const ids = ((await envolvidos(pool, tarefaId))?.todos ?? []).map(Number).filter((id) => id !== usuario.id);
      sse.enviar(ids, "tarefa-atualizada", { tarefa_id: tarefaId });
    }
    res.json(resultado);
  } catch (erro) {
    tratarErro(erro, res, next);
  }
});

// POST /api/tarefas/:id/atribuir
//   { "setor_id": 1, "assunto_id": 2 | null, "assunto_livre": "...", "usuario_ids": [..] }
// Inclui pessoas de qualquer setor/assunto na tarefa, sem tirar ninguém
// (diferente do encaminhar). As regras de quem pode receber são as da criação.
router.post("/:id/atribuir", async (req, res, next) => {
  const tarefaId = idValido(req.params.id);
  const usuario = req.usuarioAtual;
  if (!tarefaId) return res.status(400).json({ erro: "ID inválido." });

  try {
    const resultado = await emTransacao(async (client) => {
      const tarefa = (await client.query(
        `SELECT id, titulo, status, prioridade, criador_id
           FROM help001.tarefas WHERE id = $1 FOR UPDATE`,
        [tarefaId],
      )).rows[0];
      if (!tarefa || !(await podeVerTarefa(client, tarefaId, usuario))) {
        throw erroHttp(404, "Tarefa não encontrada.");
      }

      const atuais = (await client.query(
        `SELECT td.id AS destino_id, td.setor_id, td.assunto_id, td.assunto_livre,
                ta.id AS atribuicao_id, ta.usuario_id, ta.status
           FROM help001.tarefa_destinos td
           LEFT JOIN help001.tarefa_atribuicoes ta ON ta.destino_id = td.id
          WHERE td.tarefa_id = $1
          FOR UPDATE OF td`,
        [tarefaId],
      )).rows;

      const porDestino = [];
      for (const linha of atuais) {
        let d = porDestino.find((x) => x.destino_id === linha.destino_id);
        if (!d) porDestino.push(d = { ...linha, responsaveis: [] });
        if (linha.atribuicao_id != null) {
          d.responsaveis.push({ usuario_id: linha.usuario_id, status: linha.status });
        }
      }
      if (!podeAtribuir(tarefa, porDestino, usuario)) {
        throw erroHttp(
          ["CANCELADA", "CONCLUIDA"].includes(tarefa.status) ? 409 : 403,
          ["CANCELADA", "CONCLUIDA"].includes(tarefa.status)
            ? "Esta tarefa já foi encerrada."
            : "Só um responsável, quem criou ou o administrador pode atribuir pessoas.",
        );
      }

      const destino = await validarDestino(client, req.body);

      // Ninguém fica duas vezes em aberto na mesma tarefa.
      const jaTem = atuais.filter((l) =>
        destino.usuarioIds.includes(Number(l.usuario_id)) &&
        ["PENDENTE", "EM_ANDAMENTO"].includes(l.status));
      if (jaTem.length) {
        const nomes = (await client.query(
          `SELECT string_agg(nome, ', ' ORDER BY nome) AS nomes FROM help001.usuarios WHERE id = ANY($1::bigint[])`,
          [jaTem.map((l) => l.usuario_id)],
        )).rows[0].nomes;
        throw erroHttp(409, `Já está com esta tarefa em aberto: ${nomes}.`);
      }

      // Reaproveita o destino igual (mesmo setor e assunto) ou cria outro.
      let destinoId = porDestino.find((d) =>
        Number(d.setor_id) === destino.setorId &&
        (destino.assuntoId
          ? Number(d.assunto_id) === destino.assuntoId
          : d.assunto_id == null &&
            String(d.assunto_livre ?? "").toLowerCase() === String(destino.assuntoLivre).toLowerCase()),
      )?.destino_id;

      if (!destinoId) {
        destinoId = (await client.query(
          `INSERT INTO help001.tarefa_destinos (tarefa_id, setor_id, assunto_id, assunto_livre)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [tarefaId, destino.setorId, destino.assuntoId, destino.assuntoLivre],
        )).rows[0].id;
      }

      for (const usuarioId of destino.usuarioIds) {
        // A constraint atribuicao_unica: quem já esteve neste destino é reaberto.
        await client.query(
          `INSERT INTO help001.tarefa_atribuicoes (destino_id, usuario_id)
           VALUES ($1, $2)
           ON CONFLICT (destino_id, usuario_id) DO UPDATE
              SET status = 'PENDENTE', atribuida_em = now(), aberta_em = NULL,
                  alerta_gestor_em = NULL, prazo_urgente_excedido_em = NULL,
                  planejado_para = NULL, concluida_em = NULL`,
          [destinoId, usuarioId],
        );
      }

      const info = (await client.query(
        `SELECT (SELECT string_agg(nome, ', ' ORDER BY nome) FROM help001.usuarios
                  WHERE id = ANY($1::bigint[])) AS nomes,
                (SELECT nome FROM help001.setores WHERE id = $2) AS setor`,
        [destino.usuarioIds, destino.setorId],
      )).rows[0];

      const evento = (await client.query(
        `INSERT INTO help001.tarefa_historico (tarefa_id, autor_id, acao, detalhes)
         VALUES ($1, $2, 'ATRIBUIDA', $3)
         RETURNING id, acao, detalhes, criado_em`,
        [tarefaId, usuario.id, `Atribuiu a tarefa a ${info.nomes} (${info.setor}).`.slice(0, 1000)],
      )).rows[0];

      return { tarefa, usuarioIds: destino.usuarioIds, evento, nomes: info.nomes };
    });

    const { tarefa } = resultado;
    avisar(
      resultado.usuarioIds.filter((id) => id !== usuario.id),
      tarefa.prioridade === "URGENTE" ? "urgente-nova" : "tarefa-nova",
      { tarefa_id: tarefaId, titulo: tarefa.titulo, prioridade: tarefa.prioridade, autor: usuario.nome },
      {
        tipo: tarefa.prioridade === "URGENTE" ? TIPO.URGENTE_NOVA : TIPO.TAREFA_NOVA,
        tarefa_id: tarefaId,
        mensagem: `#${tarefaId} — ${tarefa.titulo} (atribuída por ${usuario.nome})`,
      },
    );
    const outros = ((await envolvidos(pool, tarefaId))?.todos ?? []).map(Number)
      .filter((id) => id !== usuario.id && !resultado.usuarioIds.includes(id));
    sse.enviar(outros, "tarefa-atualizada", { tarefa_id: tarefaId });

    res.status(201).json({ evento: resultado.evento, nomes: resultado.nomes });
  } catch (erro) {
    tratarErro(erro, res, next);
  }
});

// PATCH /api/tarefas/:id/recorrencia  { "ativa": false }
// Para a série. Vale para qualquer tarefa da série. Quem pode: quem criou
// a tarefa modelo ou o administrador.
router.patch("/:id/recorrencia", async (req, res, next) => {
  const tarefaId = idValido(req.params.id);
  const usuario = req.usuarioAtual;

  if (!tarefaId || req.body?.ativa !== false) {
    return res.status(400).json({ erro: "Envie { ativa: false } para parar a recorrência." });
  }

  try {
    await exigirTarefaVisivel(pool, tarefaId, usuario);

    const { rows } = await pool.query(
      `UPDATE help001.tarefa_recorrencias r
          SET ativa = false
         FROM help001.tarefas t, help001.tarefas modelo
        WHERE t.id = $1
          AND r.id = t.recorrencia_id
          AND modelo.id = r.tarefa_modelo_id
          AND r.ativa
          AND (modelo.criador_id = $2 OR $3::int = 1)
        RETURNING r.id`,
      [tarefaId, usuario.id, usuario.perfil_id],
    );

    if (!rows.length) {
      throw erroHttp(403, "Só quem criou a tarefa (ou o administrador) pode parar esta recorrência ativa.");
    }

    await pool.query(
      `INSERT INTO help001.tarefa_historico (tarefa_id, autor_id, acao, detalhes)
       VALUES ($1, $2, 'RECORRENCIA_ENCERRADA', 'Parou a recorrência: não serão criadas novas ocorrências.')`,
      [tarefaId, usuario.id],
    );

    res.json({ mensagem: "Recorrência encerrada." });
  } catch (erro) {
    tratarErro(erro, res, next);
  }
});

module.exports = router;
