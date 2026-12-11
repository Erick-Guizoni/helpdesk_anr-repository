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
// Campos da view help001.usuario_acesso (alias "a") usados para montar o acesso.
const CAMPOS_ACESSO = `a.eh_admin, a.eh_gestor, a.ve_todos_setores,
              a.recebe_qualquer_assunto, a.perfis`;

// Um usuário pode ter vários perfis (ex.: GESTOR + ADMINISTRADOR + GESTORES
// GERAL). Para as regras do código, perfil_id passa a ser o perfil de maior
// alcance: administrador > gestor > principal. O principal fica em
// perfil_principal_id e a lista completa em perfis.
function aplicarAcesso(usuario) {
  usuario.perfil_principal_id = usuario.perfil_id;
  usuario.perfil_id = usuario.eh_admin ? PERFIL.ADMINISTRADOR
    : usuario.eh_gestor ? PERFIL.GESTOR
    : usuario.perfil_id;
  usuario.perfis = (usuario.perfis ?? [usuario.perfil_principal_id]).map(Number);
  usuario.ve_todos_setores = usuario.ve_todos_setores === true;
  usuario.recebe_qualquer_assunto = usuario.recebe_qualquer_assunto === true;
  delete usuario.eh_admin;
  delete usuario.eh_gestor;
  return usuario;
}

async function carregarUsuario(req, res, next) {
  try {
    if (!req.session?.usuarioId) {
      return res.status(401).json({ erro: 'Faça login para continuar.' });
    }

    // Junto com o usuário vem o que ele pode, somando todos os perfis dele.
    const { rows } = await pool.query(
      `SELECT u.id, u.nome, u.setor_id, u.perfil_id, u.empresa_id, u.deve_trocar_senha,
              ${CAMPOS_ACESSO}
         FROM help001.usuarios u
         JOIN help001.usuario_acesso a ON a.usuario_id = u.id
        WHERE u.id = $1 AND u.ativo = true`,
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

    req.usuarioAtual = aplicarAcesso(usuario);
    next();
  } catch (erro) {
    next(erro);
  }
}

// Gestor "de verdade" para fins de acompanhamento: gestor do setor, ou perfil
// que enxerga todos os setores (ex.: GESTORES GERAL).
function ehGestor(usuario) {
  return usuario.perfil_id === PERFIL.GESTOR || usuario.ve_todos_setores === true;
}

// Gerenciar modelos (criar, editar, excluir tarefas modelo): administrador
// ou perfil que enxerga todos os setores (ex.: GESTORES GERAL).
function podeGerenciarModelos(usuario) {
  return usuario?.perfil_id === PERFIL.ADMINISTRADOR || usuario?.ve_todos_setores === true;
}

// Pode abrir a Consulta e acompanhar setores: administrador, gestor ou
// perfil que enxerga todos os setores.
function exigirGestao(req, res, next) {
  const u = req.usuarioAtual;
  if (!u) return next(new Error('exigirGestao usado sem carregarUsuario antes.'));
  if (u.perfil_id === PERFIL.ADMINISTRADOR || ehGestor(u)) return next();
  return res.status(403).json({ erro: 'Você não tem acesso a esta área.' });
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

module.exports = { PERFIL, exigirLogin, carregarUsuario, exigirPerfil, exigirGestao, ehGestor, podeGerenciarModelos, CAMPOS_ACESSO, aplicarAcesso };
