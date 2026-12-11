// Administração > Auditoria: lista o registro de ações (só administradores).
// GET /api/auditoria?dias=30&texto=&antes_de=<id>  (100 por vez, mais novo primeiro)

const express = require('express');
const pool = require('../db');
const { carregarUsuario, exigirPerfil, PERFIL } = require('../middleware/auth');

const router = express.Router();
router.use(carregarUsuario, exigirPerfil(PERFIL.ADMINISTRADOR));

const POR_PAGINA = 100;

router.get('/', async (req, res, next) => {
  try {
    const dias = Number(req.query.dias);
    const diasValidos = Number.isInteger(dias) && dias > 0 && dias <= 3650 ? dias : null;
    const texto = typeof req.query.texto === 'string' ? req.query.texto.trim().slice(0, 100) : '';
    const antesDe = Number(req.query.antes_de);
    const cursor = Number.isSafeInteger(antesDe) && antesDe > 0 ? antesDe : null;

    const { rows } = await pool.query(
      `SELECT a.id, a.criado_em, a.acao, a.alvo_tipo, a.alvo_id, a.alvo_nome,
              a.detalhe, a.ip, a.usuario_id, u.nome AS usuario_nome
         FROM help001.auditoria a
         LEFT JOIN help001.usuarios u ON u.id = a.usuario_id
        WHERE ($1::int IS NULL OR a.criado_em >= now() - make_interval(days => $1::int))
          AND ($2::bigint IS NULL OR a.id < $2::bigint)
          AND ($3 = '' OR concat_ws(' ', u.nome, a.acao, a.alvo_nome, a.ip, a.detalhe::text)
                          ILIKE '%' || replace(replace(replace($3, '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%')
        ORDER BY a.id DESC
        LIMIT ${POR_PAGINA + 1}`,
      [diasValidos, cursor, texto]
    );
    const temMais = rows.length > POR_PAGINA;
    res.json({ registros: rows.slice(0, POR_PAGINA), tem_mais: temMais });
  } catch (erro) {
    next(erro);
  }
});

module.exports = router;
