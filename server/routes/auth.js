const express = require('express');
const bcrypt = require('bcrypt');
const rateLimit = require('express-rate-limit');
const pool = require('../db');
const { registrar } = require('../services/auditoria');
const { exigirLogin, CAMPOS_ACESSO, aplicarAcesso } = require('../middleware/auth');

const router = express.Router();

// Conta só as tentativas que FALHARAM. Dentro da VPN vários computadores
// podem sair pelo mesmo IP; contar logins certos travaria o escritório todo.
const limiteTentativas = {
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { erro: 'Muitas tentativas. Tente novamente mais tarde.' }
};

const limitarLogin = rateLimit(limiteTentativas);
const limitarTrocaSenha = rateLimit(limiteTentativas);

// POST /api/auth/login
router.post('/login', limitarLogin, async (req, res, next) => {
  try {
    const { usuario, senha } = req.body ?? {};

    if (typeof usuario !== 'string' || typeof senha !== 'string' ||
        !usuario.trim() || !senha) {
      return res.status(400).json({ erro: 'Informe usuário e senha.' });
    }

    const { rows } = await pool.query(
      `SELECT id, usuario, nome, senha_hash, deve_trocar_senha, ativo,
              setor_id, perfil_id, empresa_id
         FROM help001.usuarios
        WHERE usuario = $1`,
      [usuario.trim()]
    );

    const conta = rows[0];
    const senhaCorreta = conta && conta.ativo
      ? await bcrypt.compare(senha, conta.senha_hash)
      : false;

    if (!senhaCorreta) {
      registrar({
        usuarioId: conta?.id ?? null,
        acao: 'Falha de login',
        alvoNome: usuario.trim().slice(0, 60),
        detalhe: conta && !conta.ativo ? { motivo: 'usuário inativo' } : null,
        ip: req.ip
      });
      return res.status(401).json({ erro: 'Usuário ou senha inválidos.' });
    }

    // Evita reaproveitar uma sessão anterior após novo login.
    req.session.regenerate((erro) => {
      if (erro) return next(erro);

      req.session.usuarioId = conta.id;
      registrar({ usuarioId: conta.id, acao: 'Entrou', ip: req.ip });
      req.session.save((erroSalvar) => {
        if (erroSalvar) return next(erroSalvar);

        res.json({
          usuario: {
            id: conta.id,
            usuario: conta.usuario,
            nome: conta.nome,
            setor_id: conta.setor_id,
            perfil_id: conta.perfil_id,
            empresa_id: conta.empresa_id,
            deve_trocar_senha: conta.deve_trocar_senha
          }
        });
      });
    });
  } catch (erro) {
    next(erro);
  }
});

// GET /api/me (montada em index.js)
async function me(req, res, next) {
  try {
    const { rows } = await pool.query(
      `SELECT u.id, u.usuario, u.nome, u.setor_id, u.perfil_id, u.empresa_id,
              u.deve_trocar_senha, s.nome AS setor,
              ${CAMPOS_ACESSO}
         FROM help001.usuarios u
         JOIN help001.setores s ON s.id = u.setor_id
         JOIN help001.usuario_acesso a ON a.usuario_id = u.id
        WHERE u.id = $1 AND u.ativo = true`,
      [req.session.usuarioId]
    );

    if (!rows.length) {
      return req.session.destroy(() =>
        res.status(401).json({ erro: 'Sessão inválida.' })
      );
    }

    res.json({ usuario: aplicarAcesso(rows[0]) });
  } catch (erro) {
    next(erro);
  }
}

// POST /api/auth/trocar-senha
router.post('/trocar-senha', exigirLogin, limitarTrocaSenha,
  async (req, res, next) => {
    try {
      const { senhaAtual, novaSenha } = req.body ?? {};

      if (typeof senhaAtual !== 'string' ||
          typeof novaSenha !== 'string' ||
          novaSenha.length < 8 ||
          novaSenha.length > 72) {
        return res.status(400).json({
          erro: 'Informe a senha atual e uma nova senha entre 8 e 72 caracteres.'
        });
      }

      const { rows } = await pool.query(
        `SELECT senha_hash FROM help001.usuarios
          WHERE id = $1 AND ativo = true`,
        [req.session.usuarioId]
      );

      if (!rows.length ||
          !(await bcrypt.compare(senhaAtual, rows[0].senha_hash))) {
        return res.status(401).json({ erro: 'Senha atual incorreta.' });
      }

      if (senhaAtual === novaSenha) {
        return res.status(400).json({ erro: 'Escolha uma senha diferente da atual.' });
      }

      const hash = await bcrypt.hash(novaSenha, 12);

      await pool.query(
        `UPDATE help001.usuarios
            SET senha_hash = $1,
                deve_trocar_senha = false,
                atualizado_em = now()
          WHERE id = $2`,
        [hash, req.session.usuarioId]
      );

      res.json({ mensagem: 'Senha alterada com sucesso.' });
    } catch (erro) {
      next(erro);
    }
  }
);

// POST /api/auth/logout
router.post('/logout', exigirLogin, (req, res, next) => {
  req.session.destroy((erro) => {
    if (erro) return next(erro);
    res.clearCookie('helpdesk.sid');
    res.json({ mensagem: 'Sessão encerrada.' });
  });
});

module.exports = { router, me };
