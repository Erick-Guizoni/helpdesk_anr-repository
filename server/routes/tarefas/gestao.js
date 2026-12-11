// /api/tarefas — Tornar urgente e transformar em/desfazer modelo.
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
  envolvidos,
  ehEmitente,
  dataBr,
  registrar,
} = require("./comum");

module.exports = function registrarRotas(router) {

  // POST /api/tarefas/:id/urgente  { "motivo": "..." }
  // Torna urgente uma tarefa já criada (surgiu uma urgência em cima dela).
  // Fica igual a uma urgente criada agora: sem vencimento, avisa os
  // responsáveis com o alerta de urgente e os prazos (2 min para o gestor,
  // 5 min depois de abrir) contam a partir deste momento (urgente_desde).
  // Pode: quem criou a tarefa ou o administrador.
  router.post("/:id/urgente", async (req, res, next) => {
    const tarefaId = idValido(req.params.id);
    const usuario = req.usuarioAtual;
    if (!tarefaId) return res.status(400).json({ erro: "Tarefa inválida." });
    const motivo = typeof req.body?.motivo === "string" ? req.body.motivo.trim().slice(0, 500) : "";

    try {
      const resultado = await emTransacao(async (client) => {
        const tarefa = (await client.query(
          `SELECT t.id, t.titulo, t.status, t.prioridade, t.criador_id, t.eh_modelo,
                  to_char(t.vencimento, 'YYYY-MM-DD') AS vencimento,
                  r.ativa AS recorrencia_ativa
             FROM help001.tarefas t
             LEFT JOIN help001.tarefa_recorrencias r ON r.id = t.recorrencia_id
            WHERE t.id = $1 FOR UPDATE OF t`, [tarefaId])).rows[0];
        if (!tarefa || !(await podeVerTarefa(client, tarefaId, usuario))) {
          throw erroHttp(404, "Tarefa não encontrada.");
        }
        if (!ehEmitente(tarefa, usuario)) {
          throw erroHttp(403, "Só quem criou a tarefa (ou o administrador) pode torná-la urgente.");
        }
        if (["CONCLUIDA", "CANCELADA"].includes(tarefa.status)) {
          throw erroHttp(409, "Esta tarefa já foi encerrada.");
        }
        if (tarefa.prioridade === "URGENTE") throw erroHttp(409, "Esta tarefa já é urgente.");
        if (tarefa.recorrencia_ativa) {
          throw erroHttp(409, "Esta tarefa se repete: a urgência passaria para as próximas também. Pare a recorrência antes ou crie uma tarefa urgente separada.");
        }

        await client.query(
          `UPDATE help001.tarefas
              SET prioridade = 'URGENTE', vencimento = NULL, urgente_desde = now()
            WHERE id = $1`, [tarefaId]);
        // Os responsáveis em aberto recebem como uma urgente nova: os alertas
        // voltam a valer e a tarefa precisa ser aberta de novo.
        const { rows: atribuicoes } = await client.query(
          `UPDATE help001.tarefa_atribuicoes ta
              SET aberta_em = NULL, alerta_gestor_em = NULL, prazo_urgente_excedido_em = NULL
             FROM help001.tarefa_destinos td
            WHERE td.id = ta.destino_id AND td.tarefa_id = $1
              AND ta.status IN ('PENDENTE', 'EM_ANDAMENTO')
            RETURNING ta.usuario_id`, [tarefaId]);

        const partes = ["Tornou a tarefa URGENTE"];
        if (tarefa.vencimento) partes.push(`o vencimento ${dataBr(tarefa.vencimento)} foi retirado`);
        const evento = await registrar(client, tarefaId, usuario.id, "TORNOU_URGENTE",
          `${partes.join("; ")}.${motivo ? ` Motivo: ${motivo}` : ""}`);
        return { tarefa, evento, responsaveis: [...new Set(atribuicoes.map((a) => Number(a.usuario_id)))] };
      });

      const { tarefa } = resultado;
      avisar(
        resultado.responsaveis.filter((id) => id !== Number(usuario.id)),
        "urgente-nova",
        { tarefa_id: tarefaId, titulo: tarefa.titulo, prioridade: "URGENTE", autor: usuario.nome },
        {
          tipo: TIPO.URGENTE_NOVA,
          tarefa_id: tarefaId,
          mensagem: `#${tarefaId} — ${tarefa.titulo} agora é URGENTE (por ${usuario.nome})${motivo ? `: ${motivo}` : ""}`,
        },
      );
      const outros = ((await envolvidos(pool, tarefaId))?.todos ?? []).map(Number)
        .filter((id) => id !== Number(usuario.id));
      sse.enviar(outros, "tarefa-atualizada", { tarefa_id: tarefaId });

      res.json({ evento: resultado.evento, mensagem: "A tarefa agora é urgente. Os responsáveis foram avisados." });
    } catch (erro) {
      tratarErro(erro, res, next);
    }
  });

  // PATCH /api/tarefas/:id/modelo  { "modelo": true | false }
  // Transforma a PRÓPRIA tarefa em tarefa modelo (ou volta a ser tarefa normal).
  // Como modelo: sem vencimento e sem plano, sem atendimento; continua na tela
  // de quem criou e dos responsáveis, mas não conta como pendente.
  // Pode: administrador e GESTORES GERAL (podeGerenciarModelos).
  router.patch("/:id/modelo", async (req, res, next) => {
    const tarefaId = idValido(req.params.id);
    const usuario = req.usuarioAtual;
    if (!tarefaId) return res.status(400).json({ erro: "Tarefa inválida." });
    if (typeof req.body?.modelo !== "boolean") return res.status(400).json({ erro: "Informe modelo: true ou false." });
    const virarModelo = req.body.modelo;

    try {
      const resultado = await emTransacao(async (client) => {
        const tarefa = (await client.query(
          `SELECT t.id, t.status, t.criador_id, t.eh_modelo,
                  to_char(t.vencimento, 'YYYY-MM-DD') AS vencimento,
                  r.ativa AS recorrencia_ativa
             FROM help001.tarefas t
             LEFT JOIN help001.tarefa_recorrencias r ON r.id = t.recorrencia_id
            WHERE t.id = $1 FOR UPDATE OF t`, [tarefaId])).rows[0];
        if (!tarefa || !(await podeVerTarefa(client, tarefaId, usuario))) {
          throw erroHttp(404, "Tarefa não encontrada.");
        }
        if (!podeGerenciarModelos(usuario)) {
          throw erroHttp(403, "Só administradores e gestores gerais gerenciam tarefas modelo.");
        }
        if (tarefa.status === "CANCELADA") throw erroHttp(409, "Esta tarefa foi cancelada.");
        if (tarefa.eh_modelo === virarModelo) return { alterado: false };
        if (virarModelo && tarefa.recorrencia_ativa) {
          throw erroHttp(409, "Esta tarefa faz parte de uma recorrência ativa. Pare a recorrência antes de transformá-la em modelo.");
        }

        if (virarModelo) {
          await client.query(
            `UPDATE help001.tarefas SET eh_modelo = true, vencimento = NULL, data_inicio = NULL
              WHERE id = $1`, [tarefaId]);
          await client.query(
            `UPDATE help001.tarefa_atribuicoes ta SET planejado_para = NULL
               FROM help001.tarefa_destinos td
              WHERE td.id = ta.destino_id AND td.tarefa_id = $1`, [tarefaId]);
        } else {
          await client.query(`UPDATE help001.tarefas SET eh_modelo = false WHERE id = $1`, [tarefaId]);
        }
        const evento = await registrar(client, tarefaId, usuario.id,
          virarModelo ? "VIROU_MODELO" : "DEIXOU_DE_SER_MODELO",
          virarModelo
            ? `Transformou a tarefa em tarefa modelo${tarefa.vencimento ? ` (o vencimento ${dataBr(tarefa.vencimento)} foi retirado)` : ""}.`
            : "A tarefa deixou de ser modelo e voltou a ser uma tarefa normal.");
        return { alterado: true, evento };
      });

      if (resultado.alterado) {
        const outros = ((await envolvidos(pool, tarefaId))?.todos ?? []).map(Number)
          .filter((id) => id !== Number(usuario.id));
        sse.enviar(outros, "tarefa-atualizada", { tarefa_id: tarefaId });
      }
      res.json({ ...resultado, mensagem: virarModelo ? "A tarefa agora é um modelo." : "A tarefa voltou a ser normal." });
    } catch (erro) {
      tratarErro(erro, res, next);
    }
  });
};
