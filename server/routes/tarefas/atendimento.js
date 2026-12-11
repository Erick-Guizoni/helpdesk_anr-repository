// /api/tarefas — Abrir, planejamento, menções e conversa (mensagens).
// (Parte de server/routes/tarefas.js, dividido em módulos sem mudar o código.)
const pool = require("../../db");
const sse = require("../../services/sse");
const { avisar, TIPO } = require("../../services/avisos");
const {
  idValido,
  dataValida,
  erroHttp,
  emTransacao,
  tratarErro,
  diaBr,
  pessoasMencionaveis,
  vinculadosTarefa,
  MENCAO_TODOS,
  envolvidos,
  exigirTarefaVisivel,
} = require("./comum");

module.exports = function registrarRotas(router) {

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
  // Corpo: { "planejado_para": "2026-11-12" | null, "motivo": "..." }
  // Muda só o planejamento de quem recebeu; o vencimento do criador não muda.
  // O motivo é obrigatório e vai para o histórico.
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
    const motivo = typeof req.body?.motivo === "string"
      ? req.body.motivo.replace(/\s+/g, " ").trim() : "";
    if (motivo.length < 3 || motivo.length > 500) {
      return res.status(400).json({ erro: "Informe o motivo da mudança do planejamento." });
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
            `Planejamento de ${usuario.nome} mudou de ${diaBr(atribuicao.antigo)} para ${diaBr(novaData)}. Motivo: ${motivo}`,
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
      const vinculados = (await vinculadosTarefa(pool, tarefaId))
        .filter((id) => id !== Number(req.usuarioAtual.id));
      res.json({
        pessoas: pessoas.filter((p) => p.id !== req.usuarioAtual.id),
        eu: { id: req.usuarioAtual.id, nome: req.usuarioAtual.nome },
        // Quantos o @TODOS avisaria (vinculados à tarefa, menos eu).
        todos: vinculados.length,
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
      // @TODOS: todos os vinculados à tarefa (quem criou e os responsáveis).
      let viaTodos = [];
      if (MENCAO_TODOS.test(texto)) {
        viaTodos = (await vinculadosTarefa(pool, tarefaId))
          .filter((id) => id !== Number(usuario.id) && !mencionados.includes(id));
      }
      const trecho = `"${texto.slice(0, 140)}${texto.length > 140 ? "…" : ""}"`;
      avisar(
        viaTodos,
        "tarefa-mencao",
        { tarefa_id: tarefaId, titulo: quem.titulo, autor: usuario.nome },
        {
          tipo: TIPO.MENCAO,
          tarefa_id: tarefaId,
          mensagem: `${usuario.nome} chamou todos (@TODOS) em #${tarefaId} — ${quem.titulo}: ${trecho}`,
        },
      );
      mencionados = [...mencionados, ...viaTodos];

      avisar(
        mencionados.filter((id) => !viaTodos.includes(id)),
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
};
