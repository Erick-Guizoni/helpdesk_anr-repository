const express = require('express');
const { carregarUsuario } = require('../middleware/auth');
const sse = require('../services/sse');

const router = express.Router();

// GET /api/eventos — conexão SSE do usuário logado.
router.get('/', carregarUsuario, sse.conectar);

module.exports = router;
