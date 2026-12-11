// /api/tarefas — Cancelar tarefa, vencimento e pedidos de prazo.
// (Parte de server/routes/tarefas.js, dividido em módulos sem mudar o código.)
const pool = require("../../db");
const { podeGerenciarModelos } = require("../../middleware/auth");
const sse = require("../../services/sse");
const { avisar, TIPO } = require("../../services/avisos");
const { podeVerTarefa } = require("../../middleware/permissao");
const {
  idValido,
  erroHttp,
  emTransacao,
  tratarErro,
  ehEmitente,
  dataBr,
  textoLimpo,
  dataOuNulo,
  responsaveisEmAberto,
  registrar,
  gravarVencimento,
  tarefaParaPrazo,
} = require("./comum");

module.exports = function registrarRotas(router) {

  // POST /api/tarefas/:id/cancelar  { "motivo": "..." }
  // Quem criou (ou o administrador) cancela, desde que ninguém tenha iniciado.
  router.post("/:id/cancelar", async (req, res, next) => {
    const tarefaId = idValido(req.params.id);
    const usuario = req.usuarioAtual;
    const motivo = textoLimpo(req.body?.motivo, 500);
    if (!tarefaId) return res.status(400).json({ erro: "ID inválido." });

    try {
      const resultado = await emTransacao(async (client) => {
        const tarefa = (await client.query(
          `SELECT id, titulo, status, criador_id, eh_modelo FROM help001.tarefas WHERE id = $1 FOR UPDATE`,
          [tarefaId],
        )).rows[0];
        if (!tarefa || !(await podeVerTarefa(client, tarefaId, usuario))) {
          throw erroHttp(404, "Tarefa não encontrada.");
        }
        const gerenteModelo = tarefa.eh_modelo && podeGerenciarModelos(usuario);
        if (!ehEmitente(tarefa, usuario) && !gerenteModelo) throw erroHttp(403, "Só quem criou a tarefa pode cancelá-la.");
        if (tarefa.status === "CANCELADA") throw erroHttp(409, "A tarefa já está cancelada.");

        const iniciadas = Number((await client.query(
          `SELECT COUNT(*) AS n
             FROM help001.tarefa_atribuicoes ta
             JOIN help001.tarefa_destinos td ON td.id = ta.destino_id
            WHERE td.tarefa_id = $1 AND ta.status IN ('EM_ANDAMENTO', 'CONCLUIDA')`,
          [tarefaId],
        )).rows[0].n);
        // Modelo pode ser excluído a qualquer momento (não tem atendimento).
        if (!tarefa.eh_modelo && (iniciadas > 0 || tarefa.status !== "PENDENTE")) {
          throw erroHttp(409, "O atendimento já foi iniciado; a tarefa não pode mais ser cancelada.");
        }

        const avisados = await responsaveisEmAberto(client, tarefaId);
        await client.query(`UPDATE help001.tarefas SET status = 'CANCELADA' WHERE id = $1`, [tarefaId]);
        await client.query(
          `UPDATE help001.tarefa_solicitacoes_prazo SET status = 'CANCELADA'
            WHERE tarefa_id = $1 AND status = 'PENDENTE'`,
          [tarefaId],
        );
        const evento = await registrar(client, tarefaId, usuario.id, "TAREFA_CANCELADA",
          `Cancelou a tarefa.${motivo ? ` Motivo: ${motivo}` : ""}`);
        return { tarefa, avisados, evento };
      });

      const { tarefa, avisados } = resultado;
      // Excluir um modelo não avisa ninguém (não era uma tarefa em atendimento).
      if (!tarefa.eh_modelo) avisar(avisados.filter((id) => id !== Number(usuario.id)), "tarefa-cancelada",
        { tarefa_id: tarefaId, titulo: tarefa.titulo, autor: usuario.nome, motivo },
        {
          tipo: TIPO.TAREFA_CANCELADA,
          tarefa_id: tarefaId,
          mensagem: `#${tarefaId} — ${tarefa.titulo}: cancelada por ${usuario.nome}.${motivo ? ` Motivo: ${motivo}` : ""}`.slice(0, 500),
        });
      res.json({ evento: resultado.evento, status_tarefa: "CANCELADA" });
    } catch (erro) {
      tratarErro(erro, res, next);
    }
  });

  // PATCH /api/tarefas/:id/vencimento  { "vencimento": "2026-12-10" | null, "descricao": "..." }
  // O emitente coloca, troca ou tira o vencimento. Fica no histórico.
  router.patch("/:id/vencimento", async (req, res, next) => {
    const tarefaId = idValido(req.params.id);
    const usuario = req.usuarioAtual;
    const novo = dataOuNulo(req.body?.vencimento);
    const descricao = textoLimpo(req.body?.descricao, 500);
    if (!tarefaId || novo === undefined) return res.status(400).json({ erro: "Data inválida." });
    if (descricao.length < 3) return res.status(400).json({ erro: "Informe o motivo da alteração." });

    try {
      const resultado = await emTransacao(async (client) => {
        const tarefa = await tarefaParaPrazo(client, tarefaId, usuario);
        if (!ehEmitente(tarefa, usuario)) throw erroHttp(403, "Só quem criou a tarefa pode alterar o vencimento.");
        if ((tarefa.vencimento ?? null) === novo) throw erroHttp(400, "O vencimento já é esse.");
        const virouNormal = await gravarVencimento(client, tarefa, novo);
        const evento = await registrar(client, tarefaId, usuario.id, "VENCIMENTO_ALTERADO",
          `${novo ? (tarefa.vencimento ? "Alterou" : "Colocou") : "Tirou"} o vencimento: ` +
          `${dataBr(tarefa.vencimento)} → ${dataBr(novo)}. Motivo: ${descricao}` +
          (virouNormal ? " (a tarefa deixou de ser urgente)" : ""));
        return { tarefa, evento, avisados: await responsaveisEmAberto(client, tarefaId) };
      });
      const { tarefa, avisados } = resultado;
      avisar(avisados.filter((id) => id !== Number(usuario.id)), "tarefa-prazo",
        { tarefa_id: tarefaId, titulo: tarefa.titulo, autor: usuario.nome, texto: `novo vencimento: ${dataBr(novo)}` },
        {
          tipo: TIPO.PRAZO_ALTERADO,
          tarefa_id: tarefaId,
          mensagem: `#${tarefaId} — ${tarefa.titulo}: ${usuario.nome} mudou o vencimento para ${dataBr(novo)}. ${descricao}`.slice(0, 500),
        });
      res.json({ evento: resultado.evento, vencimento: novo });
    } catch (erro) {
      tratarErro(erro, res, next);
    }
  });

  // POST /api/tarefas/:id/solicitacoes-prazo  { "novo_vencimento": "..." | null, "motivo": "..." }
  // Um responsável pede novo prazo (ou para tirar o vencimento). Fica pendente
  // até quem criou aceitar ou recusar.
  router.post("/:id/solicitacoes-prazo", async (req, res, next) => {
    const tarefaId = idValido(req.params.id);
    const usuario = req.usuarioAtual;
    const novo = dataOuNulo(req.body?.novo_vencimento);
    const motivo = textoLimpo(req.body?.motivo, 500);
    if (!tarefaId || novo === undefined) return res.status(400).json({ erro: "Data inválida." });
    if (motivo.length < 3) return res.status(400).json({ erro: "Explique o motivo do pedido." });

    try {
      const resultado = await emTransacao(async (client) => {
        const tarefa = await tarefaParaPrazo(client, tarefaId, usuario);
        const abertos = await responsaveisEmAberto(client, tarefaId);
        if (!abertos.includes(Number(usuario.id))) {
          throw erroHttp(403, "Só quem está com a tarefa em aberto pode pedir novo prazo.");
        }
        if ((tarefa.vencimento ?? null) === novo) throw erroHttp(400, "O vencimento já é esse.");
        if (novo && tarefa.data_inicio && novo < tarefa.data_inicio) {
          throw erroHttp(400, `O vencimento não pode ser antes da data inicial (${dataBr(tarefa.data_inicio)}).`);
        }
        const pendente = (await client.query(
          `SELECT id FROM help001.tarefa_solicitacoes_prazo WHERE tarefa_id = $1 AND status = 'PENDENTE'`,
          [tarefaId],
        )).rows[0];
        if (pendente) throw erroHttp(409, "Já existe um pedido de prazo esperando resposta nesta tarefa.");

        const solicitacao = (await client.query(
          `INSERT INTO help001.tarefa_solicitacoes_prazo
             (tarefa_id, solicitante_id, vencimento_atual, novo_vencimento, motivo)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id`,
          [tarefaId, usuario.id, tarefa.vencimento, novo, motivo],
        )).rows[0];
        const evento = await registrar(client, tarefaId, usuario.id, "PRAZO_SOLICITADO",
          `Pediu ${novo ? `novo vencimento: ${dataBr(tarefa.vencimento)} → ${dataBr(novo)}` : "para tirar o vencimento"}. Motivo: ${motivo} (aguardando quem criou)`);
        return { tarefa, solicitacao, evento };
      });
      const { tarefa } = resultado;
      if (Number(tarefa.criador_id) !== Number(usuario.id)) {
        avisar([Number(tarefa.criador_id)], "tarefa-prazo",
          { tarefa_id: tarefaId, titulo: tarefa.titulo, autor: usuario.nome, texto: "pediu um novo prazo" },
          {
            tipo: TIPO.PRAZO_SOLICITADO,
            tarefa_id: tarefaId,
            mensagem: `#${tarefaId} — ${tarefa.titulo}: ${usuario.nome} pede ${novo ? `vencimento em ${dataBr(novo)}` : "tirar o vencimento"}. ${motivo}`.slice(0, 500),
          });
      }
      res.status(201).json({ solicitacao_id: resultado.solicitacao.id, evento: resultado.evento });
    } catch (erro) {
      tratarErro(erro, res, next);
    }
  });

  // PATCH /api/tarefas/:id/solicitacoes-prazo/:sid  { "aceitar": true|false, "resposta": "..." }
  router.patch("/:id/solicitacoes-prazo/:sid", async (req, res, next) => {
    const tarefaId = idValido(req.params.id);
    const sid = idValido(req.params.sid);
    const usuario = req.usuarioAtual;
    const aceitar = req.body?.aceitar;
    const resposta = textoLimpo(req.body?.resposta, 500);
    if (!tarefaId || !sid || typeof aceitar !== "boolean") {
      return res.status(400).json({ erro: "Informe se aceita ou recusa o pedido." });
    }

    try {
      const resultado = await emTransacao(async (client) => {
        const tarefa = await tarefaParaPrazo(client, tarefaId, usuario);
        if (!ehEmitente(tarefa, usuario)) throw erroHttp(403, "Só quem criou a tarefa pode responder o pedido.");
        const pedido = (await client.query(
          `SELECT s.id, s.solicitante_id, s.status, u.nome AS solicitante,
                  to_char(s.novo_vencimento, 'YYYY-MM-DD') AS novo_vencimento
             FROM help001.tarefa_solicitacoes_prazo s
             JOIN help001.usuarios u ON u.id = s.solicitante_id
            WHERE s.id = $1 AND s.tarefa_id = $2
            FOR UPDATE OF s`,
          [sid, tarefaId],
        )).rows[0];
        if (!pedido) throw erroHttp(404, "Pedido não encontrado.");
        if (pedido.status !== "PENDENTE") throw erroHttp(409, "Este pedido já foi respondido.");

        const virouNormal = aceitar ? await gravarVencimento(client, tarefa, pedido.novo_vencimento) : false;
        await client.query(
          `UPDATE help001.tarefa_solicitacoes_prazo
              SET status = $2, respondido_por = $3, respondido_em = now(), resposta = NULLIF($4, '')
            WHERE id = $1`,
          [sid, aceitar ? "ACEITA" : "RECUSADA", usuario.id, resposta],
        );
        const evento = await registrar(client, tarefaId, usuario.id, aceitar ? "PRAZO_ACEITO" : "PRAZO_RECUSADO",
          `${aceitar ? "Aceitou" : "Recusou"} o pedido de prazo de ${pedido.solicitante}` +
          (aceitar ? ` (vencimento: ${dataBr(pedido.novo_vencimento)})` : "") +
          (virouNormal ? " — a tarefa deixou de ser urgente" : "") +
          (resposta ? `. ${resposta}` : "."));
        return { tarefa, pedido, evento };
      });
      const { tarefa, pedido } = resultado;
      if (Number(pedido.solicitante_id) !== Number(usuario.id)) {
        avisar([Number(pedido.solicitante_id)], "tarefa-prazo",
          { tarefa_id: tarefaId, titulo: tarefa.titulo, autor: usuario.nome,
            texto: aceitar ? "aceitou seu pedido de prazo" : "recusou seu pedido de prazo" },
          {
            tipo: aceitar ? TIPO.PRAZO_ACEITO : TIPO.PRAZO_RECUSADO,
            tarefa_id: tarefaId,
            mensagem: `#${tarefaId} — ${tarefa.titulo}: ${usuario.nome} ${aceitar ? `aceitou o novo prazo (${dataBr(pedido.novo_vencimento)})` : "recusou o pedido de prazo"}.${resposta ? ` ${resposta}` : ""}`.slice(0, 500),
          });
      }
      const outros = await responsaveisEmAberto(pool, tarefaId);
      sse.enviar(outros.filter((id) => id !== Number(usuario.id) && id !== Number(pedido.solicitante_id)),
        "tarefa-atualizada", { tarefa_id: tarefaId });
      res.json({ evento: resultado.evento });
    } catch (erro) {
      tratarErro(erro, res, next);
    }
  });
};
