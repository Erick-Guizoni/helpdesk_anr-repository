const express = require('express');
const pool = require('../db');
const { carregarUsuario } = require('../middleware/auth');

const router = express.Router();
router.use(carregarUsuario);

// GET /api/notificacoes — sino do topo.
// Devolve as 30 mais recentes (lidas e não lidas) e quantas ainda não foram lidas.
// Serve também para quem estava com o app fechado ver o que chegou.
router.get('/', async (req, res, next) => {
  try {
    const [lista, contagem] = await Promise.all([
      pool.query(
        `SELECT n.id, n.tarefa_id, n.tipo, n.mensagem, n.criado_em,
                (n.lida_em IS NOT NULL) AS lida
           FROM help001.notificacoes n
          WHERE n.usuario_id = $1
          ORDER BY n.criado_em DESC, n.id DESC
          LIMIT 30`,
        [req.usuarioAtual.id]
      ),
      pool.query(
        `SELECT COUNT(*) AS total
           FROM help001.notificacoes
          WHERE usuario_id = $1 AND lida_em IS NULL`,
        [req.usuarioAtual.id]
      )
    ]);
    res.json({ notificacoes: lista.rows, nao_lidas: contagem.rows[0].total });
  } catch (erro) {
    next(erro);
  }
});

// POST /api/notificacoes/lidas  { "ids": [1, 2] }  — sem ids, marca todas.
router.post('/lidas', async (req, res, next) => {
  const ids = Array.isArray(req.body?.ids)
    ? req.body.ids.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0).slice(0, 200)
    : null;

  try {
    const { rowCount } = await pool.query(
      `UPDATE help001.notificacoes
          SET lida_em = now()
        WHERE usuario_id = $1
          AND lida_em IS NULL
          AND ($2::bigint[] IS NULL OR id = ANY($2::bigint[]))`,
      [req.usuarioAtual.id, ids]
    );
    res.json({ marcadas: rowCount });
  } catch (erro) {
    next(erro);
  }
});

module.exports = router;
