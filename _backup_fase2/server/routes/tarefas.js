const express = require("express");
const pool = require("../db");
const { carregarUsuario } = require("../middleware/auth");
const sse = require("../services/sse");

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
// Consulta apenas as atribuições do usuário autenticado.
router.get("/minhas", async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT
         ta.id AS atribuicao_id,
         ta.status AS status_atribuicao,
         ta.atribuida_em,
         t.id AS tarefa_id,
         t.titulo,
         t.prioridade,
         t.status AS status_tarefa,
         t.criado_em,
         t.vencimento,
         criador.nome AS autor,
         empresa.nome AS empresa_origem,
         setor.nome AS setor,
         COALESCE(td.assunto_livre, assunto.nome) AS assunto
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
       ORDER BY
         CASE WHEN ta.status IN ('CONCLUIDA', 'CANCELADA')
              THEN 1 ELSE 0 END,
         CASE WHEN t.prioridade = 'URGENTE'
              THEN 0 ELSE 1 END,
         t.criado_em DESC,
         ta.id DESC
       LIMIT 200`,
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
      pool.query(
        `SELECT u.id, u.nome, u.setor_id, u.perfil_id,
                ar.assunto_id
           FROM help001.usuarios u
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
      "Solicitar assinatura"
    ]
  }

  Checklist é opcional. Para assunto livre, assunto_id deve ser null
  e assunto_livre deve conter o texto informado pelo usuário.

  A descrição é texto simples. Esta rota ainda não recebe anexos,
  HTML fornecido pelo cliente nem recorrência.
*/

// GET /api/tarefas/:id
router.get("/:id", async (req, res, next) => {
  const tarefaId = idValido(req.params.id);

  if (!tarefaId) {
    return res.status(400).json({ erro: "ID de tarefa inválido." });
  }

  try {
    const usuarioId = req.usuarioAtual.id;

    const tarefaResult = await pool.query(
      `SELECT
         t.id, t.titulo, t.descricao_html, t.prioridade, t.status,
         t.data_inicio, t.vencimento, t.criado_em, t.concluido_em,
         criador.nome AS autor,
         empresa.nome AS empresa_origem
       FROM help001.tarefas t
       JOIN help001.usuarios criador ON criador.id = t.criador_id
       JOIN help001.empresas empresa ON empresa.id = t.empresa_origem_id
       WHERE t.id = $1
         AND (
           t.criador_id = $2
           OR EXISTS (
             SELECT 1
             FROM help001.tarefa_destinos td
             JOIN help001.tarefa_atribuicoes ta
               ON ta.destino_id = td.id
             WHERE td.tarefa_id = t.id
               AND ta.usuario_id = $2
           )
         )`,
      [tarefaId, usuarioId],
    );

    // Mesma resposta para tarefa inexistente e tarefa sem autorização.
    if (!tarefaResult.rows.length) {
      return res.status(404).json({ erro: "Tarefa não encontrada." });
    }

    const [destinosResult, checklistResult, historicoResult] =
      await Promise.all([
        pool.query(
          `SELECT
             td.id, setor.nome AS setor,
             COALESCE(td.assunto_livre, assunto.nome) AS assunto,
             ta.id AS atribuicao_id, ta.status AS status_atribuicao,
             (ta.usuario_id = $2) AS minha_atribuicao,
             ta.atribuida_em, usuario.nome AS responsavel
           FROM help001.tarefa_destinos td
           JOIN help001.setores setor ON setor.id = td.setor_id
           LEFT JOIN help001.assuntos assunto ON assunto.id = td.assunto_id
           LEFT JOIN help001.tarefa_atribuicoes ta ON ta.destino_id = td.id
           LEFT JOIN help001.usuarios usuario ON usuario.id = ta.usuario_id
           WHERE td.tarefa_id = $1
           ORDER BY td.id, ta.id`,
          [tarefaId, usuarioId],
        ),
        pool.query(
          `SELECT id, texto, concluido, ordem
           FROM help001.tarefa_checklist
           WHERE tarefa_id = $1
           ORDER BY ordem, id`,
          [tarefaId],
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
      ]);

    // Agrupa as linhas das atribuições sem repetir o destino.
    const destinosPorId = new Map();

    for (const linha of destinosResult.rows) {
      if (!destinosPorId.has(linha.id)) {
        destinosPorId.set(linha.id, {
          id: linha.id,
          setor: linha.setor,
          assunto: linha.assunto,
          responsaveis: [],
        });
      }

      if (linha.atribuicao_id != null) {
        destinosPorId.get(linha.id).responsaveis.push({
          atribuicao_id: linha.atribuicao_id,
          nome: linha.responsavel,
          status: linha.status_atribuicao,
          atribuida_em: linha.atribuida_em,
          minha_atribuicao: linha.minha_atribuicao,
        });
      }
    }

    return res.json({
      tarefa: tarefaResult.rows[0],
      destinos: [...destinosPorId.values()],
      checklist: checklistResult.rows,
      historico: historicoResult.rows,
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
router.patch(
  "/:id/atribuicoes/:atribuicaoId/status",
  async (req, res, next) => {
    const tarefaId = idValido(req.params.id);
    const atribuicaoId = idValido(req.params.atribuicaoId);
    const novoStatus = req.body?.status;

    if (
      !tarefaId ||
      !atribuicaoId ||
      !["EM_ANDAMENTO", "CONCLUIDA"].includes(novoStatus)
    ) {
      return res.status(400).json({ erro: "Dados da atribuição inválidos." });
    }

    let client;

    try {
      client = await pool.connect();
      await client.query("BEGIN");

      // Serializa alterações das atribuições da mesma tarefa.
      const tarefaResult = await client.query(
        `SELECT id, status, criador_id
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

      const pendentesResult = await client.query(
        `SELECT
         COUNT(*) FILTER (
           WHERE ta.status NOT IN ('CONCLUIDA', 'CANCELADA')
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
        novoStatus === "CONCLUIDA"
          ? "Finalizou sua atribuição."
          : "Iniciou sua atribuição.";

      const historicoResult = await client.query(
        `INSERT INTO help001.tarefa_historico
         (tarefa_id, autor_id, atribuicao_id, acao, detalhes)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, acao, detalhes, criado_em`,
        [tarefaId, req.usuarioAtual.id, atribuicaoId, acao, detalhes],
      );

      await client.query("COMMIT");

      // O criador acompanha o andamento sem precisar recarregar a tela.
      sse.enviar([tarefaResult.rows[0].criador_id], "tarefa-atualizada", {
        tarefa_id: tarefaId,
        status_tarefa: statusTarefa,
      });

      return res.json({
        atribuicao_id: atribuicaoId,
        status_atribuicao: novoStatus,
        status_tarefa: statusTarefa,
        alterado: true,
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
  const checklist = req.body?.checklist ?? [];

  const checklistValido =
    Array.isArray(checklist) &&
    checklist.length <= 100 &&
    checklist.every(
      (texto) =>
        typeof texto === "string" &&
        texto.trim().length > 0 &&
        texto.trim().length <= 255,
    );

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

  let client;

  try {
    client = await pool.connect();
    await client.query("BEGIN");

    const destinosValidados = [];

    for (const destino of destinos) {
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

      const usuariosResult = await client.query(
        `SELECT id, setor_id, perfil_id
           FROM help001.usuarios
          WHERE id = ANY($1::bigint[]) AND ativo = true
          FOR SHARE`,
        [ids],
      );

      if (
        usuariosResult.rows.length !== ids.length ||
        usuariosResult.rows.some(
          (usuario) =>
            usuario.setor_id !== setorId ||
            (assunto?.somente_gestor && usuario.perfil_id !== 2),
        )
      ) {
        throw Object.assign(
          new Error("Selecione responsáveis ativos e elegíveis do setor."),
          { httpStatus: 400 },
        );
      }

      if (assunto && !assunto.permite_responsavel_livre) {
        const vinculosResult = await client.query(
          `SELECT usuario_id
             FROM help001.assunto_responsaveis
            WHERE assunto_id = $1
              AND usuario_id = ANY($2::bigint[])`,
          [assuntoId, ids],
        );

        if (vinculosResult.rows.length !== ids.length) {
          throw Object.assign(
            new Error("Um responsável não está vinculado ao assunto."),
            { httpStatus: 400 },
          );
        }
      }

      destinosValidados.push({
        setorId,
        assuntoId: usaTextoLivre ? null : assuntoId,
        assuntoLivre: usaTextoLivre ? assuntoLivre : null,
        usuarioIds: ids,
      });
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
    for (const [ordem, texto] of checklist.entries()) {
      await client.query(
        `INSERT INTO help001.tarefa_checklist
           (tarefa_id, texto, ordem)
         VALUES ($1, $2, $3)`,
        [tarefaId, texto.trim(), ordem],
      );
    }

    await client.query(
      `INSERT INTO help001.tarefa_historico
         (tarefa_id, autor_id, acao, detalhes)
       VALUES ($1, $2, 'CRIADA', 'Tarefa criada e atribuída')`,
      [tarefaId, req.usuarioAtual.id],
    );

    await client.query("COMMIT");

    // Avisa os responsáveis que estão com o app aberto.
    sse.enviar(
      destinosValidados.flatMap((destino) => destino.usuarioIds),
      prioridade === "URGENTE" ? "urgente-nova" : "tarefa-nova",
      { tarefa_id: tarefaId, titulo, prioridade },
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

module.exports = router;
