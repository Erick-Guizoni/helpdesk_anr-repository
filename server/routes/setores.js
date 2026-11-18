// Tela 12 — Cadastro de setores (somente administrador).
// O código do setor é gerado sozinho (o próximo número livre).
// Todo setor novo já nasce com o assunto "Outros Assuntos", que deixa
// escolher qualquer pessoa ativa do setor; assim ele já pode receber tarefas.

const express = require('express');
const pool = require('../db');
const { carregarUsuario, exigirPerfil, PERFIL } = require('../middleware/auth');

const router = express.Router();
router.use(carregarUsuario, exigirPerfil(PERFIL.ADMINISTRADOR));

function codigoValido(valor) {
  const numero = Number(valor);
  return Number.isInteger(numero) && numero >= 1 && numero <= 99999 ? numero : null;
}

// Nomes de setor seguem o padrão do cadastro: em maiúsculas (TI, RH, VENDAS).
function nomeValido(valor) {
  const nome = typeof valor === 'string'
    ? valor.trim().replace(/\s+/g, ' ').toLocaleUpperCase('pt-BR')
    : '';
  return nome && nome.length <= 60 ? nome : null;
}

// GET /api/setores — todos, com quantas pessoas ativas, gestores e assuntos.
router.get('/', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT s.id, s.nome, s.ativo,
              (SELECT COUNT(*) FROM help001.usuarios u
                WHERE u.setor_id = s.id AND u.ativo) AS usuarios_ativos,
              (SELECT COUNT(*) FROM help001.usuarios u
                 JOIN help001.usuario_acesso x ON x.usuario_id = u.id
                WHERE u.setor_id = s.id AND u.ativo AND x.eh_gestor) AS gestores,
              (SELECT COUNT(*) FROM help001.assuntos a
                WHERE a.setor_id = s.id AND a.ativo) AS assuntos
         FROM help001.setores s
        ORDER BY s.ativo DESC, s.nome`
    );
    res.json({ setores: rows });
  } catch (erro) {
    next(erro);
  }
});

// POST /api/setores  { "nome": "JURÍDICO" }
router.post('/', async (req, res, next) => {
  const nome = nomeValido(req.body?.nome);
  if (!nome) {
    return res.status(400).json({ erro: 'Informe o nome do setor (até 60 caracteres).' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Trava só a geração do código, para dois cadastros ao mesmo tempo não
    // pegarem o mesmo número.
    await client.query('LOCK TABLE help001.setores IN SHARE ROW EXCLUSIVE MODE');
    const { rows } = await client.query(
      `INSERT INTO help001.setores (id, nome)
       SELECT COALESCE(MAX(id), 0) + 1, $1 FROM help001.setores
       RETURNING id, nome, ativo`,
      [nome]
    );
    await client.query(
      `INSERT INTO help001.assuntos (setor_id, nome, permite_responsavel_livre)
       VALUES ($1, 'Outros Assuntos', true)`,
      [rows[0].id]
    );
    await client.query('COMMIT');
    res.status(201).json({ setor: rows[0], mensagem: 'Setor cadastrado.' });
  } catch (erro) {
    await client.query('ROLLBACK').catch(() => {});
    if (erro.code === '23505') {
      return res.status(409).json({ erro: 'Já existe um setor com esse nome.' });
    }
    next(erro);
  } finally {
    client.release();
  }
});

// PATCH /api/setores/:id  { "nome": "...", "ativo": false }
router.patch('/:id', async (req, res, next) => {
  const codigo = codigoValido(req.params.id);
  const nome = req.body?.nome === undefined ? undefined : nomeValido(req.body.nome);
  const ativo = req.body?.ativo;

  if (!codigo || nome === null || (ativo !== undefined && typeof ativo !== 'boolean') ||
      (nome === undefined && ativo === undefined)) {
    return res.status(400).json({ erro: 'Dados inválidos.' });
  }

  try {
    // Desativar um setor com gente ativa deixaria pessoas sem setor válido.
    if (ativo === false) {
      const { rows } = await pool.query(
        `SELECT COUNT(*) AS total FROM help001.usuarios
          WHERE setor_id = $1 AND ativo = true`,
        [codigo]
      );
      if (Number(rows[0].total) > 0) {
        return res.status(409).json({
          erro: `Este setor ainda tem ${rows[0].total} usuário(s) ativo(s). Mude-os de setor ou desative-os antes.`
        });
      }
    }

    const { rows } = await pool.query(
      `UPDATE help001.setores
          SET nome = COALESCE($2, nome),
              ativo = COALESCE($3, ativo)
        WHERE id = $1
        RETURNING id, nome, ativo`,
      [codigo, nome ?? null, ativo ?? null]
    );

    if (!rows.length) return res.status(404).json({ erro: 'Setor não encontrado.' });
    res.json({
      setor: rows[0],
      mensagem: ativo === false ? 'Setor desativado.' : ativo === true ? 'Setor reativado.' : 'Setor atualizado.'
    });
  } catch (erro) {
    if (erro.code === '23505') {
      return res.status(409).json({ erro: 'Já existe um setor com esse nome.' });
    }
    next(erro);
  }
});

module.exports = router;
