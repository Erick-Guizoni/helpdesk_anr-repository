const pool = require('../db');

// Perfis com significado fixo no sistema (tabela help001.perfis).
const PERFIL = Object.freeze({
  ADMINISTRADOR: 1,
  GESTOR: 2
});

// Só confere se existe sessão. Usado nas rotas que funcionam mesmo antes
// da troca obrigatória de senha (/api/me, troca de senha, logout).
function exigirLogin(req, res, next) {
  if (!req.session?.usuarioId) {
    return res.status(401).json({ erro: 'Faça login para continuar.' });
  }
  next();
}

// Confere a sessão no banco, bloqueia quem ainda precisa trocar a senha e
// deixa os dados do usuário em req.usuarioAtual para as rotas seguintes.
async function carregarUsuario(req, res, next) {
  try {
    if (!req.session?.usuarioId) {
      return res.status(401).json({ erro: 'Faça login para continuar.' });
    }

    const { rows } = await pool.query(
      `SELECT id, nome, setor_id, perfil_id, empresa_id, deve_trocar_senha
         FROM help001.usuarios
        WHERE id = $1 AND ativo = true`,
      [req.session.usuarioId]
    );

    const usuario = rows[0];

    if (!usuario) {
      return res.status(401).json({ erro: 'Sessão inválida.' });
    }

    if (usuario.deve_trocar_senha) {
      return res.status(403).json({
        erro: 'Troque sua senha antes de continuar.',
        codigo: 'TROCA_SENHA_OBRIGATORIA'
      });
    }

    req.usuarioAtual = usuario;
    next();
  } catch (erro) {
    next(erro);
  }
}

// Uso: router.use(carregarUsuario, exigirPerfil(PERFIL.ADMINISTRADOR))
function exigirPerfil(...perfisPermitidos) {
  return (req, res, next) => {
    if (!req.usuarioAtual) {
      return next(new Error('exigirPerfil usado sem carregarUsuario antes.'));
    }

    if (!perfisPermitidos.includes(req.usuarioAtual.perfil_id)) {
      return res.status(403).json({ erro: 'Você não tem acesso a esta área.' });
    }

    next();
  };
}

module.exports = { PERFIL, exigirLogin, carregarUsuario, exigirPerfil };
