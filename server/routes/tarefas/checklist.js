// /api/tarefas — Checklist: excluir e adicionar itens.
// (Parte de server/routes/tarefas.js, dividido em módulos sem mudar o código.)
const pool = require("../../db");
const {
  idValido,
  erroHttp,
  emTransacao,
  tratarErro,
  itemChecklist,
  exigirTarefaVisivel,
  excluirChecklist,
} = require("./comum");

module.exports = function registrarRotas(router) {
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
};
