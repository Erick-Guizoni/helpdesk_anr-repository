// /api/tarefas — Detalhe da tarefa, conclusão de item do checklist e mudança de status da atribuição.
// (Parte de server/routes/tarefas.js, dividido em módulos sem mudar o código.)
const pool = require("../../db");
const { PERFIL, podeGerenciarModelos } = require("../../middleware/auth");
const sse = require("../../services/sse");
const { avisar, TIPO } = require("../../services/avisos");
const { podeVerTarefa, podeEncaminhar } = require("../../middleware/permissao");
const recorrencia = require("../../services/recorrencia");
const {
  idValido,
  envolvidos,
  podeRemoverPessoa,
  ajustarPermissoesModelo,
  podeAtribuir,
  ehEmitente,
} = require("./comum");

module.exports = function registrarRotas(router) {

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

      // Abrir a tarefa NÃO marca as notificações como lidas: a pessoa marca
      // no ✓ do sino (pedido de 28/11).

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
             t.criado_em, t.concluido_em, t.criador_id, t.eh_modelo,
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
          `SELECT c.id, c.texto, c.concluido, c.ordem, c.grupo,
                  (c.criado_por = $2) AS pode_excluir,
                  (c.criado_por = $2) AS criei_item,
                  to_char(c.lembrete_em, 'YYYY-MM-DD') AS lembrete_em, c.lembrete_texto,
                  COALESCE((SELECT json_agg(json_build_object('id', u.id, 'nome', u.nome) ORDER BY u.nome)
                              FROM help001.tarefa_checklist_responsaveis cr
                              JOIN help001.usuarios u ON u.id = cr.usuario_id
                             WHERE cr.item_id = c.id), '[]') AS responsaveis
           FROM help001.tarefa_checklist c
           WHERE c.tarefa_id = $1
           ORDER BY c.ordem, c.id`,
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
          `SELECT a.id, a.codigo, a.nome_original, a.mime, a.tamanho_bytes, a.criado_em,
                  a.imagem_inline,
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
            pode_remover: podeRemoverPessoa(usuario, tarefaResult.rows[0], {
              status: linha.status_atribuicao,
              setor_id: linha.setor_id,
            }),
          });
        }
      }

      const tarefa = tarefaResult.rows[0];
      const souEmitente = ehEmitente(tarefa, usuario);
      if (tarefa.eh_modelo) {
        const gerencia = podeGerenciarModelos(usuario) && tarefa.status !== "CANCELADA";
        for (const d of destinosPorId.values()) for (const p of d.responsaveis) p.pode_remover = gerencia;
      }
      const todosResp = [...destinosPorId.values()].flatMap((d) => d.responsaveis);
      const meusAbertos = todosResp.some((p) =>
        Number(p.usuario_id) === Number(usuario.id) && ["PENDENTE", "EM_ANDAMENTO"].includes(p.status));
      const encerrada = ["CANCELADA", "CONCLUIDA"].includes(tarefa.status);

      // Pessoas da tarefa (para vincular itens do checklist).
      const pessoasTarefa = new Map([[Number(tarefa.criador_id), tarefa.autor]]);
      for (const p of todosResp) {
        if (["PENDENTE", "EM_ANDAMENTO", "CONCLUIDA"].includes(p.status)) pessoasTarefa.set(Number(p.usuario_id), p.nome);
      }

      // Checklist: quem pode marcar (se tem gente vinculada, só ela) e configurar.
      for (const item of checklistResult.rows) {
        const vinculados = item.responsaveis.map((p) => Number(p.id));
        item.pode_marcar = tarefa.status !== "CANCELADA" &&
          (!vinculados.length || vinculados.includes(Number(usuario.id)));
        item.pode_vincular = tarefa.status !== "CANCELADA" && (souEmitente || item.criei_item);
        item.pode_editar = item.pode_vincular;
        if (tarefa.eh_modelo) {
          // Modelo: só quem gerencia modelos mexe no checklist.
          const gerencia = podeGerenciarModelos(usuario) && tarefa.status !== "CANCELADA";
          item.pode_marcar = gerencia;
          item.pode_vincular = gerencia;
          item.pode_editar = gerencia;
        }
        item.pode_lembrete = tarefa.status !== "CANCELADA";
        delete item.criei_item;
      }

      // Pedido de prazo pendente (e os últimos respondidos).
      const solicitacoesResult = await pool.query(
        `SELECT s.id, s.status, s.motivo, s.resposta, s.criado_em, s.respondido_em,
                to_char(s.vencimento_atual, 'YYYY-MM-DD') AS vencimento_atual,
                to_char(s.novo_vencimento, 'YYYY-MM-DD') AS novo_vencimento,
                u.nome AS solicitante, s.solicitante_id
           FROM help001.tarefa_solicitacoes_prazo s
           JOIN help001.usuarios u ON u.id = s.solicitante_id
          WHERE s.tarefa_id = $1
          ORDER BY s.criado_em DESC
          LIMIT 10`,
        [tarefaId],
      );
      const pedidoPendente = solicitacoesResult.rows.find((x) => x.status === "PENDENTE") ?? null;

      // Se a tarefa faz parte de uma série recorrente, mostra a regra.
      const recorrenciaResult = await pool.query(
        `SELECT r.id, r.frequencia, r.intervalo, r.modo, r.ativa, r.dias_semana,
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
        pessoas_tarefa: [...pessoasTarefa].map(([id, nome]) => ({ id, nome })),
        pedido_prazo: pedidoPendente,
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
              pode_editar:
                serie.modelo_criador_id === usuario.id || usuario.perfil_id === 1,
            }
          : null,
        permissoes: ajustarPermissoesModelo(tarefa, usuario, {
          // Quem pode ver a tarefa pode responder, anexar e adicionar itens,
          // enquanto ela não estiver cancelada.
          pode_participar: tarefa.status !== "CANCELADA",
          // O título só pode ser corrigido por quem criou (ou o administrador).
          pode_editar_titulo:
            tarefa.status !== "CANCELADA" &&
            (Number(tarefa.criador_id) === Number(usuario.id) ||
              usuario.perfil_id === PERFIL.ADMINISTRADOR),
          pode_editar_descricao:
            tarefa.status !== "CANCELADA" &&
            (Number(tarefa.criador_id) === Number(usuario.id) ||
              usuario.perfil_id === PERFIL.ADMINISTRADOR),
          pode_atribuir: podeAtribuir(tarefa, [...destinosPorId.values()], usuario),
          // Cancelar: quem criou, enquanto ninguém iniciou o atendimento.
          pode_cancelar: souEmitente && tarefa.status === "PENDENTE" &&
            !todosResp.some((p) => ["EM_ANDAMENTO", "CONCLUIDA"].includes(p.status)),
          pode_alterar_vencimento: souEmitente && !encerrada && !tarefa.eh_modelo,
          // Tornar recorrente (a regra de uma série vem em recorrencia.pode_editar).
          pode_tornar_recorrente: souEmitente && tarefa.status !== "CANCELADA" && !tarefa.eh_modelo,
          pode_solicitar_prazo: !encerrada && meusAbertos && !souEmitente && !pedidoPendente && !tarefa.eh_modelo,
          pode_responder_prazo: souEmitente && !encerrada && Boolean(pedidoPendente),
          // Tarefa modelo: sem atendimento; serve de base para uma tarefa nova.
          eh_modelo: tarefa.eh_modelo === true,
          pode_usar_modelo: tarefa.eh_modelo === true && tarefa.status !== "CANCELADA",
          // Transformar esta tarefa em modelo (ou voltar a ser normal):
          // administrador e GESTORES GERAL.
          pode_mudar_modelo: podeGerenciarModelos(usuario) && tarefa.status !== "CANCELADA",
          pode_gerenciar_modelos: podeGerenciarModelos(usuario),
          // "Tornar urgente" (menu ⋯ do detalhe): quem criou ou o admin,
          // com a tarefa em aberto e ainda normal.
          pode_tornar_urgente: souEmitente && !tarefa.eh_modelo && tarefa.prioridade !== "URGENTE"
            && !["CONCLUIDA", "CANCELADA"].includes(tarefa.status),
        }),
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

      // Item vinculado a pessoas: só elas marcam.
      const vinculados = (await client.query(
        `SELECT cr.usuario_id FROM help001.tarefa_checklist_responsaveis cr
           JOIN help001.tarefa_checklist c ON c.id = cr.item_id
          WHERE cr.item_id = $1 AND c.tarefa_id = $2`,
        [itemId, tarefaId],
      )).rows.map((l) => Number(l.usuario_id));
      if (vinculados.length && !vinculados.includes(Number(req.usuarioAtual.id))) {
        await client.query("ROLLBACK");
        return res.status(403).json({ erro: "Este item está com outra pessoa; só ela pode marcá-lo." });
      }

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
                        AND ta.status <> 'CANCELADA'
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
                     AND ta.status <> 'CANCELADA'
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
  //   Reabrir: { "status": "EM_ANDAMENTO" | "PENDENTE", "motivo": "..." } numa
  //   atribuição CONCLUIDA (ex.: surgiu informação nova e é preciso refazer).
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
      const motivo = typeof req.body?.motivo === "string"
        ? req.body.motivo.replace(/\s+/g, " ").trim().slice(0, 500)
        : "";
      // Ao finalizar, a descrição do que foi feito é obrigatória (histórico).
      const descricaoFinal = typeof req.body?.descricao === "string"
        ? req.body.descricao.replace(/\s+/g, " ").trim().slice(0, 1000)
        : "";

      if (novoStatus === "CONCLUIDA" && descricaoFinal.length < 3) {
        return res.status(400).json({ erro: "Descreva o que foi feito para finalizar a tarefa." });
      }

      if (
        !tarefaId ||
        !atribuicaoId ||
        !["PENDENTE", "EM_ANDAMENTO", "CONCLUIDA"].includes(novoStatus) ||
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

        const reabrindo =
          atribuicao.status === "CONCLUIDA" &&
          ["PENDENTE", "EM_ANDAMENTO"].includes(novoStatus);

        const transicaoValida =
          reabrindo ||
          (atribuicao.status === "PENDENTE" && novoStatus === "EM_ANDAMENTO") ||
          (atribuicao.status === "EM_ANDAMENTO" && novoStatus === "CONCLUIDA");

        if (!transicaoValida) {
          await client.query("ROLLBACK");
          return res.status(409).json({
            erro: atribuicao.status === "ENCAMINHADA"
              ? "Esta atribuição foi encaminhada para outra pessoa."
              : "Inicie a atribuição antes de finalizá-la.",
          });
        }

        // Reabrir pede o motivo: fica no histórico para quem acompanha.
        if (reabrindo && motivo.length < 3) {
          await client.query("ROLLBACK");
          return res.status(400).json({ erro: "Informe o motivo para reabrir a tarefa." });
        }
        const tarefaEstavaConcluida = tarefaResult.rows[0].status === "CONCLUIDA";

        await client.query(
          `UPDATE help001.tarefa_atribuicoes
        SET status = $2::varchar(20),
            aberta_em = CASE
              WHEN $2::varchar(20) = 'EM_ANDAMENTO' THEN COALESCE(aberta_em, now())
              ELSE aberta_em
            END,
            concluida_em = CASE
              WHEN $2::varchar(20) = 'CONCLUIDA' THEN now()
              WHEN $3::boolean THEN NULL
              ELSE concluida_em
            END
      WHERE id = $1`,
          [atribuicaoId, novoStatus, reabrindo],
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
        const algumaIniciada = (await client.query(
          `SELECT EXISTS (
             SELECT 1 FROM help001.tarefa_atribuicoes ta
               JOIN help001.tarefa_destinos td ON td.id = ta.destino_id
              WHERE td.tarefa_id = $1 AND ta.status IN ('EM_ANDAMENTO', 'CONCLUIDA')
           ) AS sim`,
          [tarefaId],
        )).rows[0].sim;
        const statusTarefa = tarefaConcluida
          ? "CONCLUIDA"
          : algumaIniciada ? "EM_ANDAMENTO" : "PENDENTE";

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

        const acao = reabrindo
          ? "ATRIBUICAO_REABERTA"
          : novoStatus === "CONCLUIDA"
            ? "ATRIBUICAO_CONCLUIDA"
            : "ATRIBUICAO_INICIADA";

        const detalhes = reabrindo
          ? `Reabriu sua parte${tarefaEstavaConcluida ? " (a tarefa voltou a ficar em aberto)" : ""}. Motivo: ${motivo}`
          : novoStatus !== "CONCLUIDA"
            ? "Iniciou sua atribuição."
            : (finalizadosPorMim.length
              ? `Finalizou a tarefa para todos (${finalizadosPorMim.length + 1} responsáveis).`
              : escopo === "TODOS"
                ? "Finalizou a tarefa para todos."
                : "Finalizou sua parte.") + ` Descrição: ${descricaoFinal}`;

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

        // Reaberta: quem criou e os outros responsáveis ficam sabendo.
        if (reabrindo) {
          const outros = ((await envolvidos(pool, tarefaId))?.todos ?? []).map(Number)
            .filter((id) => id !== Number(req.usuarioAtual.id));
          avisar(outros, "tarefa-reaberta",
            { tarefa_id: tarefaId, status_tarefa: statusTarefa,
              titulo: tarefaResult.rows[0].titulo, autor: req.usuarioAtual.nome, motivo },
            {
              tipo: TIPO.TAREFA_REABERTA,
              tarefa_id: tarefaId,
              mensagem: `#${tarefaId} — ${tarefaResult.rows[0].titulo}: reaberta por ${req.usuarioAtual.nome}. Motivo: ${motivo}`.slice(0, 500),
            });
        }

        // Quem teve a parte finalizada por outra pessoa fica sabendo.
        if (finalizadosPorMim.length) {
          avisar(finalizadosPorMim.filter((id) => id !== req.usuarioAtual.id), "tarefa-concluida",
            { tarefa_id: tarefaId, titulo: tarefaResult.rows[0].titulo, autor: req.usuarioAtual.nome },
            {
              tipo: TIPO.TAREFA_CONCLUIDA,
              tarefa_id: tarefaId,
              mensagem: `#${tarefaId} — ${tarefaResult.rows[0].titulo}: finalizada para todos por ${req.usuarioAtual.nome}. ${descricaoFinal}`.slice(0, 500),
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
              mensagem: `#${tarefaId} — ${tarefaResult.rows[0].titulo}: concluída por ${req.usuarioAtual.nome}. ${descricaoFinal}`.slice(0, 500),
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
};
