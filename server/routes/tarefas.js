// /api/tarefas — as rotas ficam em server/routes/tarefas/ (um arquivo por
// assunto) e as funções compartilhadas em tarefas/comum.js. A ordem em que as
// rotas são registradas é a mesma de antes da divisão.
const express = require("express");
const pool = require("../db");
const { carregarUsuario, podeGerenciarModelos } = require("../middleware/auth");
const { ROTA_TAREFA, LIVRE_EM_MODELO, ROTA_ATENDIMENTO } = require("./tarefas/comum");

const router = express.Router();

// Sessão válida e senha já trocada; preenche req.usuarioAtual.
router.use(carregarUsuario);
// Tarefa modelo: só administrador e GESTORES GERAL (podeGerenciarModelos)
// criam, editam e excluem; modelo não tem atendimento (ver ROTA_ATENDIMENTO
// em tarefas/comum.js).
router.use(async (req, res, next) => {
  if (req.method === "GET") return next();
  const rota = ROTA_TAREFA.exec(req.path);
  if (!rota) return next();
  try {
    const { rows } = await pool.query(
      "SELECT eh_modelo FROM help001.tarefas WHERE id = $1", [Number(rota[1])]);
    if (!rows[0]?.eh_modelo) return next();
    if (!podeGerenciarModelos(req.usuarioAtual) && !LIVRE_EM_MODELO.test(req.path)) {
      return res.status(403).json({
        erro: "Só administradores e gestores gerais podem alterar tarefas modelo. Use \"Usar este modelo\" para criar uma tarefa a partir dele.",
      });
    }
    const atendimento = ROTA_ATENDIMENTO.exec(req.path);
    if (atendimento && atendimento[2] !== "cancelar") {
      return res.status(409).json({
        erro: "Esta é uma tarefa modelo: ela não tem atendimento. Use \"Usar este modelo\" para criar uma tarefa de verdade.",
      });
    }
    next();
  } catch (erro) {
    next(erro);
  }
});

require("./tarefas/listas")(router);
require("./tarefas/detalhe")(router);
require("./tarefas/criar")(router);
require("./tarefas/atendimento")(router);
require("./tarefas/checklist")(router);
require("./tarefas/responsaveis")(router);
require("./tarefas/edicao")(router);
require("./tarefas/prazos")(router);
require("./tarefas/checklist-config")(router);
require("./tarefas/gestao")(router);

module.exports = router;
