// Tela 12 — Cadastro de perfis (somente administrador).
// Cada perfil pode ter duas opções:
//   ve_todos_setores: enxerga e acompanha as tarefas de todos os setores
//     (Consulta, aba Urgentes, alerta das urgentes paradas), como gestor geral.
//   recebe_qualquer_assunto: aparece para receber tarefa em qualquer setor e
//     assunto (perfil coringa).
// ADMINISTRADOR e GESTOR têm regras próprias no sistema e não são editáveis.

const express = require('express');
const pool = require('../db');
const { carregarUsuario, exigirPerfil, PERFIL } = require('../middleware/auth');

const router = express.Router();
router.use(carregarUsuario, exigirPerfil(PERFIL.ADMINISTRADOR));

const FIXOS = new Set([PERFIL.ADMINISTRADOR, PERFIL.GESTOR]);

function nomeValido(valor) {
  const nome = typeof valor === 'string'
    ? valor.trim().replace(/\s+/g, ' ').toLocaleUpperCase('pt-BR')
    : '';
  return nome && nome.length <= 60 ? nome : null;
}

function opcao(valor) {
  return valor === undefined ? undefined : typeof valor === 'boolean' ? valor : null;
}

// GET /api/perfis
router.get('/', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT p.id, p.nome, p.ve_todos_setores, p.recebe_qualquer_assunto,
              (SELECT COUNT(*) FROM help001.usuarios u
                WHERE u.ativo AND (u.perfil_id = p.id OR EXISTS (
                  SELECT 1 FROM help001.usuario_perfis up
                   WHERE up.usuario_id = u.id AND up.perfil_id = p.id))) AS usuarios_ativos
         FROM help001.perfis p
        ORDER BY p.id`
    );
    res.json({ perfis: rows.map((p) => ({ ...p, fixo: FIXOS.has(p.id) })) });
  } catch (erro) {
    next(erro);
  }
});

// POST /api/perfis  { nome, ve_todos_setores, recebe_qualquer_assunto }
router.post('/', async (req, res, next) => {
  const nome = nomeValido(req.body?.nome);
  const veTudo = opcao(req.body?.ve_todos_setores) ?? false;
  const recebeTudo = opcao(req.body?.recebe_qualquer_assunto) ?? false;
  if (!nome || veTudo === null || recebeTudo === null) {
    return res.status(400).json({ erro: 'Informe o nome do perfil (até 60 caracteres).' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('LOCK TABLE help001.perfis IN SHARE ROW EXCLUSIVE MODE');
    const { rows } = await client.query(
      `INSERT INTO help001.perfis (id, nome, ve_todos_setores, recebe_qualquer_assunto)
       SELECT COALESCE(MAX(id), 0) + 1, $1, $2, $3 FROM help001.perfis
       RETURNING id, nome, ve_todos_setores, recebe_qualquer_assunto`,
      [nome, veTudo, recebeTudo]
    );
    await client.query('COMMIT');
    res.status(201).json({ perfil: rows[0], mensagem: 'Perfil cadastrado.' });
  } catch (erro) {
    await client.query('ROLLBACK').catch(() => {});
    if (erro.code === '23505') return res.status(409).json({ erro: 'Já existe um perfil com esse nome.' });
    next(erro);
  } finally {
    client.release();
  }
});

// PATCH /api/perfis/:id  { nome?, ve_todos_setores?, recebe_qualquer_assunto? }
router.patch('/:id', async (req, res, next) => {
  const id = Number(req.params.id);
  const nome = req.body?.nome === undefined ? undefined : nomeValido(req.body.nome);
  const veTudo = opcao(req.body?.ve_todos_setores);
  const recebeTudo = opcao(req.body?.recebe_qualquer_assunto);

  if (!Number.isInteger(id) || id < 1 || nome === null || veTudo === null || recebeTudo === null ||
      (nome === undefined && veTudo === undefined && recebeTudo === undefined)) {
    return res.status(400).json({ erro: 'Dados inválidos.' });
  }
  if (FIXOS.has(id)) {
    return res.status(409).json({ erro: 'ADMINISTRADOR e GESTOR têm regras próprias e não podem ser alterados.' });
  }

  try {
    const { rows } = await pool.query(
      `UPDATE help001.perfis
          SET nome = COALESCE($2, nome),
              ve_todos_setores = COALESCE($3, ve_todos_setores),
              recebe_qualquer_assunto = COALESCE($4, recebe_qualquer_assunto)
        WHERE id = $1
        RETURNING id, nome, ve_todos_setores, recebe_qualquer_assunto`,
      [id, nome ?? null, veTudo ?? null, recebeTudo ?? null]
    );
    if (!rows.length) return res.status(404).json({ erro: 'Perfil não encontrado.' });
    res.json({ perfil: rows[0], mensagem: 'Perfil atualizado.' });
  } catch (erro) {
    if (erro.code === '23505') return res.status(409).json({ erro: 'Já existe um perfil com esse nome.' });
    next(erro);
  }
});

module.exports = router;
