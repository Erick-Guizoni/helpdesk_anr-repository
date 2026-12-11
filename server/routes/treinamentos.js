// Treinamentos: central de vídeos, PDFs, slides e imagens (aba no topo).
// Todos assistem; gestores e administradores publicam, editam e removem.
//
// GET    /api/treinamentos                 lista (+ pode_gerenciar)
// POST   /api/treinamentos                 cria o registro (JSON: titulo, descricao, categoria)
// PUT    /api/treinamentos/:id/arquivo     envia/troca o arquivo (corpo = bytes; cabeçalhos
//                                          X-Nome-Arquivo, X-Tipo-Arquivo, X-Duracao e X-Paginas)
// PUT    /api/treinamentos/:id/capa        envia/troca a capa (imagem até 5 MB)
// PATCH  /api/treinamentos/:id             edita título, descrição e categoria
// DELETE /api/treinamentos/:id             remove (apaga também os arquivos do disco)
// POST   /api/treinamentos/:id/visto       marca que a pessoa abriu
// GET    /api/treinamentos/arquivo/:codigo arquivo (aceita Range: avançar o vídeo)
// GET    /api/treinamentos/capa/:codigo    capa
//
// Um registro sem arquivo (envio interrompido) não aparece para ninguém; a
// tela apaga o registro se o envio falhar.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const pool = require('../db');
const { carregarUsuario, PERFIL, ehGestor } = require('../middleware/auth');

const router = express.Router();
router.use(carregarUsuario);

const PASTA = path.join(__dirname, '..', 'uploads', 'treinamentos');
const LIMITE_ARQUIVO = 1024 * 1024 * 1024; // 1 GB (o IIS também precisa aceitar: web.config)
const LIMITE_CAPA = 5 * 1024 * 1024;

// Tipo do treinamento pela extensão do arquivo. O MIME gravado é o da
// tabela (não o que o navegador disse), para o arquivo abrir certo.
const EXTENSOES = {
  mp4: ['video', 'video/mp4'],
  m4v: ['video', 'video/mp4'],
  webm: ['video', 'video/webm'],
  ogv: ['video', 'video/ogg'],
  mov: ['video', 'video/quicktime'],
  pdf: ['pdf', 'application/pdf'],
  pptx: ['slides', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  ppt: ['slides', 'application/vnd.ms-powerpoint'],
  ppsx: ['slides', 'application/vnd.openxmlformats-officedocument.presentationml.slideshow'],
  odp: ['slides', 'application/vnd.oasis.opendocument.presentation'],
  png: ['imagem', 'image/png'],
  jpg: ['imagem', 'image/jpeg'],
  jpeg: ['imagem', 'image/jpeg'],
  webp: ['imagem', 'image/webp']
};
const CAPAS = { 'image/png': true, 'image/jpeg': true, 'image/webp': true };

function podeGerenciar(usuario) {
  return usuario.perfil_id === PERFIL.ADMINISTRADOR || ehGestor(usuario);
}

function exigirGestor(req, res, next) {
  if (podeGerenciar(req.usuarioAtual)) return next();
  return res.status(403).json({ erro: 'Só gestores e administradores publicam treinamentos.' });
}

function idValido(valor) {
  const numero = Number(valor);
  return Number.isSafeInteger(numero) && numero > 0 ? numero : null;
}

function nomeSeguro(valor) {
  let nome = '';
  try { nome = decodeURIComponent(String(valor || '')); } catch { nome = ''; }
  nome = path.basename(nome).replace(/[\u0000-\u001f\u007f"\\]/g, '').trim();
  return nome.slice(0, 255) || 'arquivo';
}

function texto(valor, maximo) {
  return typeof valor === 'string' ? valor.trim().slice(0, maximo) : '';
}

const codigoAleatorio = () => crypto.randomBytes(18).toString('base64url');

// Caminho absoluto de um arquivo salvo, sem deixar escapar da pasta.
function caminhoDe(relativo) {
  if (!relativo) return null;
  const caminho = path.join(PASTA, relativo);
  return caminho.startsWith(PASTA + path.sep) ? caminho : null;
}

// Grava o corpo da requisição em disco contando os bytes.
async function receberArquivo(req, limite, mensagemLimite) {
  if (Number(req.get('content-length')) > limite) {
    throw Object.assign(new Error(mensagemLimite), { httpStatus: 413 });
  }
  const agora = new Date();
  const relativo = path.join(
    String(agora.getFullYear()),
    String(agora.getMonth() + 1).padStart(2, '0'),
    crypto.randomBytes(16).toString('hex'));
  const destino = path.join(PASTA, relativo);
  await fs.promises.mkdir(path.dirname(destino), { recursive: true });
  try {
    const tamanho = await new Promise((resolve, reject) => {
      let total = 0;
      const arquivo = fs.createWriteStream(destino, { flags: 'wx' });
      req.on('data', (pedaco) => {
        total += pedaco.length;
        if (total > limite) {
          req.unpipe(arquivo);
          arquivo.destroy();
          reject(Object.assign(new Error(mensagemLimite), { httpStatus: 413 }));
        }
      });
      req.on('aborted', () => reject(Object.assign(new Error('Envio interrompido.'), { httpStatus: 400 })));
      req.on('error', reject);
      arquivo.on('error', reject);
      arquivo.on('finish', () => resolve(total));
      req.pipe(arquivo);
    });
    if (!tamanho) throw Object.assign(new Error('O arquivo está vazio.'), { httpStatus: 400 });
    return { relativo: relativo.split(path.sep).join('/'), destino, tamanho };
  } catch (erro) {
    fs.promises.unlink(destino).catch(() => {});
    throw erro;
  }
}

function responderErroEnvio(erro, res, next) {
  if (erro.httpStatus) {
    res.set('Connection', 'close');
    return res.status(erro.httpStatus).json({ erro: erro.message });
  }
  return next(erro);
}

const CAMPOS = `
  t.id, t.titulo, t.descricao, t.categoria, t.tipo, t.nome_original, t.mime,
  t.tamanho_bytes, t.duracao_seg, t.paginas, t.codigo, t.capa_codigo, t.criado_em, t.atualizado_em,
  t.criado_por, u.nome AS autor,
  (SELECT COUNT(*) FROM help001.treinamento_vistos v WHERE v.treinamento_id = t.id)::int AS pessoas_viram`;

// ---------------------------------------------------------------- leitura
router.get('/', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT ${CAMPOS},
              EXISTS (SELECT 1 FROM help001.treinamento_vistos v
                       WHERE v.treinamento_id = t.id AND v.usuario_id = $1) AS visto
         FROM help001.treinamentos t
         LEFT JOIN help001.usuarios u ON u.id = t.criado_por
        WHERE t.removido_em IS NULL AND t.codigo IS NOT NULL
        ORDER BY t.criado_em DESC, t.id DESC`,
      [req.usuarioAtual.id]);
    res.json({ treinamentos: rows, pode_gerenciar: podeGerenciar(req.usuarioAtual) });
  } catch (erro) {
    next(erro);
  }
});

async function servir(req, res, next, coluna) {
  const codigo = String(req.params.codigo || '');
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(codigo)) return res.status(404).json({ erro: 'Arquivo não encontrado.' });
  try {
    const capa = coluna === 'capa_codigo';
    const { rows } = await pool.query(
      `SELECT nome_original, ${capa ? 'capa_caminho AS caminho, capa_mime AS mime' : 'caminho_privado AS caminho, mime'}, tipo
         FROM help001.treinamentos
        WHERE ${coluna} = $1 AND removido_em IS NULL`,
      [codigo]);
    const item = rows[0];
    const caminho = caminhoDe(item?.caminho);
    if (!caminho) return res.status(404).json({ erro: 'Arquivo não encontrado.' });

    const baixar = !capa && (item.tipo === 'slides' || req.query.baixar === '1');
    const nomeAscii = String(item.nome_original).replace(/[^\x20-\x7e]|["\\]/g, '_');
    res.set({
      'Content-Type': item.mime,
      'Content-Disposition': `${baixar ? 'attachment' : 'inline'}; filename="${nomeAscii}"; ` +
        `filename*=UTF-8''${encodeURIComponent(item.nome_original)}`,
      // O PDF abre dentro da própria tela (iframe do mesmo site).
      'X-Frame-Options': 'SAMEORIGIN',
      'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'"
    });
    // sendFile responde a Range (206), então o vídeo avança sem baixar tudo.
    res.sendFile(caminho, { acceptRanges: true, cacheControl: false, dotfiles: 'deny' }, (erro) => {
      if (erro && !res.headersSent) res.status(404).json({ erro: 'Arquivo não encontrado no disco.' });
    });
  } catch (erro) {
    next(erro);
  }
}
router.get('/arquivo/:codigo', (req, res, next) => servir(req, res, next, 'codigo'));
router.get('/capa/:codigo', (req, res, next) => servir(req, res, next, 'capa_codigo'));

router.post('/:id/visto', async (req, res, next) => {
  try {
    const id = idValido(req.params.id);
    if (!id) return res.status(400).json({ erro: 'ID inválido.' });
    await pool.query(
      `INSERT INTO help001.treinamento_vistos (treinamento_id, usuario_id)
       SELECT id, $2 FROM help001.treinamentos WHERE id = $1 AND removido_em IS NULL
       ON CONFLICT (treinamento_id, usuario_id) DO UPDATE SET ultima_em = now()`,
      [id, req.usuarioAtual.id]);
    res.json({ ok: true });
  } catch (erro) {
    next(erro);
  }
});

// ------------------------------------------------------------- publicação
function validarCampos(body) {
  const titulo = texto(body?.titulo, 150);
  const descricao = texto(body?.descricao, 5000);
  const categoria = texto(body?.categoria, 60) || 'Geral';
  if (titulo.length < 3) return { erro: 'Dê um título com pelo menos 3 letras.' };
  return { titulo, descricao, categoria };
}

router.post('/', exigirGestor, async (req, res, next) => {
  try {
    const campos = validarCampos(req.body);
    if (campos.erro) return res.status(400).json({ erro: campos.erro });
    const { rows } = await pool.query(
      `INSERT INTO help001.treinamentos (titulo, descricao, categoria, criado_por)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [campos.titulo, campos.descricao, campos.categoria, req.usuarioAtual.id]);
    res.status(201).json({ treinamento: rows[0] });
  } catch (erro) {
    next(erro);
  }
});

router.patch('/:id', exigirGestor, async (req, res, next) => {
  try {
    const id = idValido(req.params.id);
    if (!id) return res.status(400).json({ erro: 'ID inválido.' });
    const campos = validarCampos(req.body);
    if (campos.erro) return res.status(400).json({ erro: campos.erro });
    const { rowCount } = await pool.query(
      `UPDATE help001.treinamentos
          SET titulo = $2, descricao = $3, categoria = $4, atualizado_em = now()
        WHERE id = $1 AND removido_em IS NULL`,
      [id, campos.titulo, campos.descricao, campos.categoria]);
    if (!rowCount) return res.status(404).json({ erro: 'Treinamento não encontrado.' });
    res.json({ ok: true });
  } catch (erro) {
    next(erro);
  }
});

router.put('/:id/arquivo', exigirGestor, async (req, res, next) => {
  const id = idValido(req.params.id);
  if (!id) return res.status(400).json({ erro: 'ID inválido.' });
  const nome = nomeSeguro(req.get('x-nome-arquivo'));
  const extensao = path.extname(nome).slice(1).toLowerCase();
  const tipo = EXTENSOES[extensao];
  if (!tipo) {
    res.set('Connection', 'close');
    return res.status(415).json({
      erro: 'Tipo de arquivo não aceito. Use vídeo (MP4, WebM, MOV), PDF, apresentação (PPTX, PPT, ODP) ou imagem (PNG, JPG, WebP).'
    });
  }
  let recebido = null;
  try {
    const existe = await pool.query(
      'SELECT caminho_privado FROM help001.treinamentos WHERE id = $1 AND removido_em IS NULL', [id]);
    if (!existe.rows.length) {
      res.set('Connection', 'close');
      return res.status(404).json({ erro: 'Treinamento não encontrado.' });
    }
    recebido = await receberArquivo(req, LIMITE_ARQUIVO, 'O arquivo passa de 1 GB.');
    // Duração e páginas vêm do navegador de quem enviou (só para mostrar).
    const inteiroOuNulo = (valor, maximo) => {
      const n = Math.round(Number(valor));
      return Number.isFinite(n) && n > 0 && n <= maximo ? n : null;
    };
    await pool.query(
      `UPDATE help001.treinamentos
          SET tipo = $2, nome_original = $3, caminho_privado = $4, mime = $5, tamanho_bytes = $6,
              codigo = $7, duracao_seg = $8, paginas = $9,
              atualizado_em = CASE WHEN codigo IS NULL THEN atualizado_em ELSE now() END
        WHERE id = $1`,
      [id, tipo[0], nome, recebido.relativo, tipo[1], recebido.tamanho, codigoAleatorio(),
        tipo[0] === 'video' ? inteiroOuNulo(req.get('x-duracao'), 86400) : null,
        tipo[0] === 'pdf' ? inteiroOuNulo(req.get('x-paginas'), 100000) : null]);
    // Arquivo antigo (troca) sai do disco.
    const antigo = caminhoDe(existe.rows[0].caminho_privado);
    if (antigo) fs.promises.unlink(antigo).catch(() => {});
    recebido = null;
    res.json({ ok: true, tipo: tipo[0] });
  } catch (erro) {
    if (recebido) fs.promises.unlink(recebido.destino).catch(() => {});
    responderErroEnvio(erro, res, next);
  }
});

router.put('/:id/capa', exigirGestor, async (req, res, next) => {
  const id = idValido(req.params.id);
  if (!id) return res.status(400).json({ erro: 'ID inválido.' });
  const mime = String(req.get('x-tipo-arquivo') || '').toLowerCase();
  if (!CAPAS[mime]) {
    res.set('Connection', 'close');
    return res.status(415).json({ erro: 'A capa precisa ser PNG, JPG ou WebP.' });
  }
  let recebido = null;
  try {
    const existe = await pool.query(
      'SELECT capa_caminho FROM help001.treinamentos WHERE id = $1 AND removido_em IS NULL', [id]);
    if (!existe.rows.length) {
      res.set('Connection', 'close');
      return res.status(404).json({ erro: 'Treinamento não encontrado.' });
    }
    recebido = await receberArquivo(req, LIMITE_CAPA, 'A capa passa de 5 MB.');
    await pool.query(
      `UPDATE help001.treinamentos SET capa_caminho = $2, capa_mime = $3, capa_codigo = $4 WHERE id = $1`,
      [id, recebido.relativo, mime, codigoAleatorio()]);
    const antigo = caminhoDe(existe.rows[0].capa_caminho);
    if (antigo) fs.promises.unlink(antigo).catch(() => {});
    recebido = null;
    res.json({ ok: true });
  } catch (erro) {
    if (recebido) fs.promises.unlink(recebido.destino).catch(() => {});
    responderErroEnvio(erro, res, next);
  }
});

router.delete('/:id', exigirGestor, async (req, res, next) => {
  try {
    const id = idValido(req.params.id);
    if (!id) return res.status(400).json({ erro: 'ID inválido.' });
    const { rows } = await pool.query(
      `UPDATE help001.treinamentos
          SET removido_em = now(), removido_por = $2, codigo = NULL, capa_codigo = NULL
        WHERE id = $1 AND removido_em IS NULL
        RETURNING caminho_privado, capa_caminho`,
      [id, req.usuarioAtual.id]);
    if (!rows.length) return res.status(404).json({ erro: 'Treinamento não encontrado.' });
    for (const relativo of [rows[0].caminho_privado, rows[0].capa_caminho]) {
      const caminho = caminhoDe(relativo);
      if (caminho) fs.promises.unlink(caminho).catch(() => {});
    }
    res.json({ ok: true });
  } catch (erro) {
    next(erro);
  }
});

module.exports = router;
