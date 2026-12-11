const express = require('express');
const bcrypt = require('bcrypt');
const crypto = require('crypto');
const pool = require('../db');
const { carregarUsuario, exigirPerfil, PERFIL } = require('../middleware/auth');

const router = express.Router();

async function emTransacao(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const resultado = await fn(client);
    await client.query('COMMIT');
    return resultado;
  } catch (erro) {
    await client.query('ROLLBACK').catch(() => {});
    throw erro;
  } finally {
    client.release();
  }
}

// Senha temporária aleatória a cada criação ou redefinição.
// 9 bytes em base64url = 12 caracteres (letras, números, - e _).
function gerarSenhaTemporaria() {
  return crypto.randomBytes(9).toString('base64url');
}

function texto(valor, maximo) {
  return typeof valor === 'string' && valor.trim().length <= maximo
    ? valor.trim()
    : null;
}

function inteiro(valor) {
  const numero = Number(valor);
  return Number.isSafeInteger(numero) && numero > 0 ? numero : null;
}

// Perfis adicionais (além do principal). Lista de ids sem repetição; o
// principal, se vier junto, é ignorado.
function perfisExtras(valor, principal) {
  if (valor == null) return [];
  if (!Array.isArray(valor) || valor.length > 20) return null;
  const ids = valor.map(inteiro);
  if (ids.some((id) => !id)) return null;
  return [...new Set(ids)].filter((id) => id !== principal);
}

async function perfisExistem(ids) {
  if (!ids.length) return true;
  const { rows } = await pool.query(
    'SELECT COUNT(*)::int AS n FROM help001.perfis WHERE id = ANY($1::int[])', [ids]
  );
  return rows[0].n === ids.length;
}

async function gravarPerfisExtras(client, usuarioId, ids) {
  await client.query('DELETE FROM help001.usuario_perfis WHERE usuario_id = $1', [usuarioId]);
  if (ids.length) {
    await client.query(
      `INSERT INTO help001.usuario_perfis (usuario_id, perfil_id)
       SELECT $1, unnest($2::int[])`,
      [usuarioId, ids]
    );
  }
}

async function referenciasValidas(setorId, perfilId, empresaId) {
  const { rows } = await pool.query(
    `SELECT
       EXISTS(SELECT 1 FROM help001.setores
               WHERE id = $1 AND ativo = true) AS setor,
       EXISTS(SELECT 1 FROM help001.perfis
               WHERE id = $2) AS perfil,
       EXISTS(SELECT 1 FROM help001.empresas
               WHERE id = $3 AND ativo = true) AS empresa`,
    [setorId, perfilId, empresaId]
  );

  return rows[0].setor && rows[0].perfil && rows[0].empresa;
}

function dadosUsuario(body) {
  const usuario = texto(body.usuario, 60);
  const nome = texto(body.nome, 150);
  const email = body.email === '' || body.email == null
    ? null
    : texto(body.email, 254);
  const setorId = inteiro(body.setor_id);
  const perfilId = inteiro(body.perfil_id);
  const empresaId = inteiro(body.empresa_id);

  if (!usuario || !nome || !setorId || !perfilId || !empresaId ||
      !/^[a-z0-9._-]+$/.test(usuario) ||
      (email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return null;
  }

  const extras = perfisExtras(body.perfis_extras, perfilId);
  if (extras === null) return null;

  return { usuario, nome, email, setorId, perfilId, empresaId, extras };
}

// Todas as rotas abaixo exigem sessão, senha já trocada e perfil administrador.
// A checagem de origem das escritas é feita para toda a API em index.js.
router.use(carregarUsuario, exigirPerfil(PERFIL.ADMINISTRADOR));

router.get('/catalogos', async (req, res, next) => {
  try {
    const [setores, perfis, empresas] = await Promise.all([
      pool.query('SELECT id, nome FROM help001.setores WHERE ativo = true ORDER BY nome'),
      pool.query('SELECT id, nome FROM help001.perfis ORDER BY id'),
      pool.query('SELECT id, nome FROM help001.empresas WHERE ativo = true ORDER BY nome')
    ]);

    res.json({
      setores: setores.rows,
      perfis: perfis.rows,
      empresas: empresas.rows
    });
  } catch (erro) {
    next(erro);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT u.id, u.usuario, u.nome, u.email, u.ativo,
              u.deve_trocar_senha, u.setor_id, u.perfil_id, u.empresa_id,
              s.nome AS setor, p.nome AS perfil, e.nome AS empresa,
              COALESCE((SELECT array_agg(up.perfil_id ORDER BY up.perfil_id)
                          FROM help001.usuario_perfis up
                         WHERE up.usuario_id = u.id), '{}') AS perfis_extras,
              COALESCE((SELECT string_agg(px.nome, ' + ' ORDER BY px.id)
                          FROM help001.usuario_perfis up
                          JOIN help001.perfis px ON px.id = up.perfil_id
                         WHERE up.usuario_id = u.id), '') AS perfis_extras_nomes
         FROM help001.usuarios u
         JOIN help001.setores s ON s.id = u.setor_id
         JOIN help001.perfis p ON p.id = u.perfil_id
         JOIN help001.empresas e ON e.id = u.empresa_id
        ORDER BY u.nome, u.id`
    );

    res.json({ usuarios: rows });
  } catch (erro) {
    next(erro);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const dados = dadosUsuario(req.body);

    if (!dados || !(await referenciasValidas(
      dados.setorId, dados.perfilId, dados.empresaId
    )) || !(await perfisExistem(dados.extras))) {
      return res.status(400).json({ erro: 'Confira os dados do usuário.' });
    }

    const senhaTemporaria = gerarSenhaTemporaria();
    const hash = await bcrypt.hash(senhaTemporaria, 12);

    const rows = await emTransacao(async (client) => {
      const criado = await client.query(
        `INSERT INTO help001.usuarios
           (usuario, nome, email, senha_hash, deve_trocar_senha,
            setor_id, perfil_id, empresa_id)
         VALUES ($1, $2, $3, $4, true, $5, $6, $7)
         RETURNING id, usuario`,
        [
          dados.usuario, dados.nome, dados.email, hash,
          dados.setorId, dados.perfilId, dados.empresaId
        ]
      );
      await gravarPerfisExtras(client, criado.rows[0].id, dados.extras);
      return criado.rows;
    });

    // A senha só é devolvida aqui, uma vez. O banco guarda apenas o hash.
    res.status(201).json({
      usuario: rows[0],
      senha_temporaria: senhaTemporaria,
      mensagem: 'Usuário criado. Deverá trocar a senha no primeiro acesso.'
    });
  } catch (erro) {
    if (erro.code === '23505') {
      return res.status(409).json({ erro: 'Usuário ou e-mail já cadastrado.' });
    }
    next(erro);
  }
});

router.patch('/:id', async (req, res, next) => {
  try {
    const id = inteiro(req.params.id);
    const dados = dadosUsuario(req.body);

    if (!id || !dados || !(await referenciasValidas(
      dados.setorId, dados.perfilId, dados.empresaId
    )) || !(await perfisExistem(dados.extras))) {
      return res.status(400).json({ erro: 'Confira os dados do usuário.' });
    }

    // Impede o admin de tirar o próprio perfil de administrador por engano.
    if (id === req.usuarioAtual.id && dados.perfilId !== PERFIL.ADMINISTRADOR &&
        !dados.extras.includes(PERFIL.ADMINISTRADOR)) {
      return res.status(400).json({
        erro: 'Você não pode remover seu próprio perfil de administrador.'
      });
    }

    const rows = await emTransacao(async (client) => {
      const atualizado = await client.query(
      `UPDATE help001.usuarios
          SET usuario = $1,
              nome = $2,
              email = $3,
              setor_id = $4,
              perfil_id = $5,
              empresa_id = $6,
              atualizado_em = now()
        WHERE id = $7
        RETURNING id, usuario`,
      [
        dados.usuario, dados.nome, dados.email,
        dados.setorId, dados.perfilId, dados.empresaId, id
      ]
      );
      if (atualizado.rows.length) await gravarPerfisExtras(client, id, dados.extras);
      return atualizado.rows;
    });

    if (!rows.length) {
      return res.status(404).json({ erro: 'Usuário não encontrado.' });
    }

    res.json({ usuario: rows[0], mensagem: 'Usuário atualizado.' });
  } catch (erro) {
    if (erro.code === '23505') {
      return res.status(409).json({ erro: 'Usuário ou e-mail já cadastrado.' });
    }
    next(erro);
  }
});

router.patch('/:id/ativo', async (req, res, next) => {
  try {
    const id = inteiro(req.params.id);
    const ativo = req.body.ativo;

    if (!id || typeof ativo !== 'boolean') {
      return res.status(400).json({ erro: 'Dados inválidos.' });
    }

    if (id === req.usuarioAtual.id && !ativo) {
      return res.status(400).json({
        erro: 'Você não pode desativar sua própria conta.'
      });
    }

    const { rows } = await pool.query(
      `UPDATE help001.usuarios
          SET ativo = $1, atualizado_em = now()
        WHERE id = $2
        RETURNING id, ativo`,
      [ativo, id]
    );

    if (!rows.length) {
      return res.status(404).json({ erro: 'Usuário não encontrado.' });
    }

    res.json({
      usuario: rows[0],
      mensagem: ativo ? 'Usuário ativado.' : 'Usuário desativado.'
    });
  } catch (erro) {
    next(erro);
  }
});

router.post('/:id/resetar-senha', async (req, res, next) => {
  try {
    const id = inteiro(req.params.id);

    if (!id) {
      return res.status(400).json({ erro: 'ID inválido.' });
    }

    if (id === req.usuarioAtual.id) {
      return res.status(400).json({
        erro: 'Para alterar sua senha, use a opção de troca de senha.'
      });
    }

    const senhaTemporaria = gerarSenhaTemporaria();
    const hash = await bcrypt.hash(senhaTemporaria, 12);

    const { rows } = await pool.query(
      `UPDATE help001.usuarios
          SET senha_hash = $1,
              deve_trocar_senha = true,
              atualizado_em = now()
        WHERE id = $2
        RETURNING id`,
      [hash, id]
    );

    if (!rows.length) {
      return res.status(404).json({ erro: 'Usuário não encontrado.' });
    }

    res.json({
      senha_temporaria: senhaTemporaria,
      mensagem: 'Senha redefinida. O usuário deverá trocá-la no próximo acesso.'
    });
  } catch (erro) {
    next(erro);
  }
});

// Desconectar de todos os aparelhos: apaga as sessões abertas do usuário
// (ele precisa entrar de novo em todo computador/celular). Se for o próprio
// administrador, mantém só a sessão deste navegador.
router.post('/:id/desconectar', async (req, res, next) => {
  try {
    const id = inteiro(req.params.id);
    if (!id) {
      return res.status(400).json({ erro: 'ID inválido.' });
    }
    const existe = await pool.query('SELECT 1 FROM help001.usuarios WHERE id = $1', [id]);
    if (!existe.rows.length) {
      return res.status(404).json({ erro: 'Usuário não encontrado.' });
    }
    const { rowCount } = await pool.query(
      `DELETE FROM help001.session
        WHERE sess->>'usuarioId' = $1::text
          AND sid <> $2`,
      [id, id === req.usuarioAtual.id ? req.sessionID : '']
    );
    res.json({
      desconectadas: rowCount,
      mensagem: rowCount
        ? `${rowCount} ${rowCount === 1 ? 'sessão encerrada' : 'sessões encerradas'}.`
        : 'Nenhuma outra sessão aberta.'
    });
  } catch (erro) {
    next(erro);
  }
});

// Configuração de responsáveis por assunto.
// A seleção é sempre validada no servidor; não depende das opções exibidas na tela.

router.get('/assuntos/responsaveis', async (req, res, next) => {
  try {
    const [assuntos, usuarios, vinculados] = await Promise.all([
      pool.query(
        `SELECT a.id, a.nome, a.setor_id, s.nome AS setor,
                a.somente_gestor, a.permite_responsavel_livre
           FROM help001.assuntos a
           JOIN help001.setores s ON s.id = a.setor_id
          WHERE a.ativo = true
          ORDER BY s.nome, a.nome`
      ),
      pool.query(
        `SELECT u.id, u.nome, u.setor_id, u.perfil_id, x.eh_gestor AS gestor
           FROM help001.usuarios u
           JOIN help001.usuario_acesso x ON x.usuario_id = u.id
          WHERE u.ativo = true
          ORDER BY u.nome, u.id`
      ),
      pool.query(
        `SELECT ar.assunto_id, ar.usuario_id
           FROM help001.assunto_responsaveis ar
           JOIN help001.assuntos a ON a.id = ar.assunto_id
           JOIN help001.usuarios u ON u.id = ar.usuario_id
          WHERE a.ativo = true AND u.ativo = true`
      )
    ]);

    res.json({
      assuntos: assuntos.rows,
      usuarios: usuarios.rows,
      vinculados: vinculados.rows
    });
  } catch (erro) {
    next(erro);
  }
});

router.put('/assuntos/:id/responsaveis', async (req, res, next) => {
  const assuntoId = inteiro(req.params.id);
  const ids = req.body?.usuario_ids;

  if (!assuntoId || !Array.isArray(ids) || ids.length > 500 ||
      ids.some((id) => !inteiro(id))) {
    return res.status(400).json({ erro: 'Lista de responsáveis inválida.' });
  }

  const usuarioIds = ids.map(Number);

  if (new Set(usuarioIds).size !== usuarioIds.length) {
    return res.status(400).json({ erro: 'Há usuários repetidos na seleção.' });
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const assuntoResult = await client.query(
      `SELECT id, setor_id, somente_gestor, permite_responsavel_livre
         FROM help001.assuntos
        WHERE id = $1 AND ativo = true
        FOR UPDATE`,
      [assuntoId]
    );

    const assunto = assuntoResult.rows[0];

    if (!assunto) {
      await client.query('ROLLBACK');
      return res.status(404).json({ erro: 'Assunto não encontrado.' });
    }

    if (assunto.permite_responsavel_livre) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        erro: '“Outros Assuntos” permite escolher qualquer usuário ativo do setor na criação da tarefa; não exige vínculos.'
      });
    }

    const usuariosResult = await client.query(
      `SELECT u.id, u.setor_id, x.eh_gestor AS gestor
         FROM help001.usuarios u
         JOIN help001.usuario_acesso x ON x.usuario_id = u.id
        WHERE u.id = ANY($1::bigint[]) AND u.ativo = true
        FOR SHARE OF u`,
      [usuarioIds]
    );

    const validos = usuariosResult.rows;

    if (validos.length !== usuarioIds.length ||
        validos.some((u) =>
          u.setor_id !== assunto.setor_id ||
          (assunto.somente_gestor && !u.gestor)
        )) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        erro: 'Selecione apenas usuários ativos do setor. Para este assunto restrito, selecione somente gestores.'
      });
    }

    await client.query(
      'DELETE FROM help001.assunto_responsaveis WHERE assunto_id = $1',
      [assuntoId]
    );

    if (usuarioIds.length) {
      await client.query(
        `INSERT INTO help001.assunto_responsaveis (assunto_id, usuario_id)
         SELECT $1, unnest($2::bigint[])`,
        [assuntoId, usuarioIds]
      );
    }

    await client.query('COMMIT');

    res.json({ mensagem: 'Responsáveis do assunto atualizados.' });
  } catch (erro) {
    await client.query('ROLLBACK').catch(() => {});
    next(erro);
  } finally {
    client.release();
  }
});


module.exports = router;
