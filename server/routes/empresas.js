// Tela 12 — Cadastro de empresas (somente administrador).
// Os códigos das empresas são fixos e vêm do sistema da empresa
// (ex.: 1 = AGRO-MLO, 99 = ANR), por isso o id é informado, não gerado.

const express = require('express');
const pool = require('../db');
const { carregarUsuario, exigirPerfil, PERFIL } = require('../middleware/auth');

const router = express.Router();
router.use(carregarUsuario, exigirPerfil(PERFIL.ADMINISTRADOR));

function codigoValido(valor) {
  const numero = Number(valor);
  return Number.isInteger(numero) && numero >= 1 && numero <= 99999 ? numero : null;
}

function nomeValido(valor) {
  const nome = typeof valor === 'string' ? valor.trim().replace(/\s+/g, ' ') : '';
  return nome && nome.length <= 80 ? nome : null;
}

// GET /api/empresas — todas, com quantos usuários ativos cada uma tem.
router.get('/', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT e.id, e.nome, e.ativo,
              (SELECT COUNT(*) FROM help001.usuarios u
                WHERE u.empresa_id = e.id AND u.ativo) AS usuarios_ativos
         FROM help001.empresas e
        ORDER BY e.ativo DESC, e.nome`
    );
    res.json({ empresas: rows });
  } catch (erro) {
    next(erro);
  }
});

// POST /api/empresas  { "id": 206, "nome": "FEY-NOVA" }
router.post('/', async (req, res, next) => {
  const codigo = codigoValido(req.body?.id);
  const nome = nomeValido(req.body?.nome);

  if (!codigo || !nome) {
    return res.status(400).json({ erro: 'Informe o código (1 a 99999) e o nome (até 80 caracteres).' });
  }

  try {
    const { rows } = await pool.query(
      `INSERT INTO help001.empresas (id, nome) VALUES ($1, $2)
       RETURNING id, nome, ativo`,
      [codigo, nome]
    );
    res.status(201).json({ empresa: rows[0], mensagem: 'Empresa cadastrada.' });
  } catch (erro) {
    if (erro.code === '23505') {
      return res.status(409).json({ erro: 'Já existe uma empresa com esse código ou nome.' });
    }
    next(erro);
  }
});

// PATCH /api/empresas/:id  { "nome": "...", "ativo": false }
router.patch('/:id', async (req, res, next) => {
  const codigo = codigoValido(req.params.id);
  const nome = req.body?.nome === undefined ? undefined : nomeValido(req.body.nome);
  const ativo = req.body?.ativo;

  if (!codigo || nome === null || (ativo !== undefined && typeof ativo !== 'boolean') ||
      (nome === undefined && ativo === undefined)) {
    return res.status(400).json({ erro: 'Dados inválidos.' });
  }

  try {
    // Desativar uma empresa com gente ativa deixaria usuários "órfãos".
    if (ativo === false) {
      const { rows } = await pool.query(
        `SELECT COUNT(*) AS total FROM help001.usuarios
          WHERE empresa_id = $1 AND ativo = true`,
        [codigo]
      );
      if (Number(rows[0].total) > 0) {
        return res.status(409).json({
          erro: `Esta empresa ainda tem ${rows[0].total} usuário(s) ativo(s). Mude-os de empresa ou desative-os antes.`
        });
      }
    }

    const { rows } = await pool.query(
      `UPDATE help001.empresas
          SET nome = COALESCE($2, nome),
              ativo = COALESCE($3, ativo)
        WHERE id = $1
        RETURNING id, nome, ativo`,
      [codigo, nome ?? null, ativo ?? null]
    );

    if (!rows.length) return res.status(404).json({ erro: 'Empresa não encontrada.' });
    res.json({ empresa: rows[0], mensagem: 'Empresa atualizada.' });
  } catch (erro) {
    if (erro.code === '23505') {
      return res.status(409).json({ erro: 'Já existe uma empresa com esse nome.' });
    }
    next(erro);
  }
});

module.exports = router;
