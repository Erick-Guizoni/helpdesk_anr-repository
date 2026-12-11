// Anexos de tarefas, sem dependência extra.
//
// Envio: POST /api/tarefas/:id/anexos
//   Corpo = os bytes do arquivo (fetch com body: arquivo).
//   Content-Type: application/octet-stream  (sempre, para o express.json ignorar)
//   X-Nome-Arquivo: nome original, codificado com encodeURIComponent
//   X-Tipo-Arquivo: tipo MIME informado pelo navegador (ex.: image/png)
//
// Download: GET /api/anexos/:id
//   Só sai depois de conferir se o usuário pode ver a tarefa.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const pool = require('../db');
const { carregarUsuario } = require('../middleware/auth');
const { podeVerTarefa } = require('../middleware/permissao');

const router = express.Router();

const PASTA_UPLOADS = path.join(__dirname, '..', 'uploads');
const LIMITE_BYTES = 25 * 1024 * 1024; // igual ao CHECK da tabela tarefa_arquivos

// Imagens que podem abrir direto no navegador. SVG fica de fora porque
// pode conter script; todo o resto é baixado como arquivo.
const ABRE_NO_NAVEGADOR = new Set([
  'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf'
]);

function idValido(valor) {
  const numero = Number(valor);
  return Number.isSafeInteger(numero) && numero > 0 ? numero : null;
}

function nomeSeguro(valor) {
  let nome = '';
  try { nome = decodeURIComponent(String(valor || '')); } catch { nome = ''; }
  // Sem caminhos, caracteres de controle ou nomes vazios.
  nome = path.basename(nome).replace(/[\u0000-\u001f\u007f"\\]/g, '').trim();
  return nome.slice(0, 255) || 'arquivo';
}

// Código aleatório do anexo (24 caracteres: letras, números, "-" e "_").
function codigoAleatorio() {
  return crypto.randomBytes(18).toString('base64url');
}

function tipoSeguro(valor) {
  const tipo = String(valor || '').toLowerCase().trim();
  return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(tipo) && tipo.length <= 100
    ? tipo
    : 'application/octet-stream';
}

// POST /api/tarefas/:id/anexos
router.post('/tarefas/:id/anexos', carregarUsuario, async (req, res, next) => {
  const tarefaId = idValido(req.params.id);
  const usuario = req.usuarioAtual;
  const tamanhoDeclarado = Number(req.get('content-length'));

  if (!tarefaId) return res.status(400).json({ erro: 'ID de tarefa inválido.' });

  if (tamanhoDeclarado > LIMITE_BYTES) {
    return res.status(413).json({ erro: 'O arquivo passa de 25 MB.' });
  }

  let destino = null;

  try {
    if (!(await podeVerTarefa(pool, tarefaId, usuario))) {
      return res.status(404).json({ erro: 'Tarefa não encontrada.' });
    }

    const nome = nomeSeguro(req.get('x-nome-arquivo'));
    const tipo = tipoSeguro(req.get('x-tipo-arquivo'));
    // Print colado na resposta: fica só na conversa, fora da lista de anexos.
    const naConversa = req.get('x-imagem-inline') === '1' && tipo.startsWith('image/');

    // Nome aleatório em subpasta por ano/mês; o nome original fica só no banco.
    const agora = new Date();
    const relativo = path.join(
      String(agora.getFullYear()),
      String(agora.getMonth() + 1).padStart(2, '0'),
      crypto.randomBytes(16).toString('hex')
    );
    destino = path.join(PASTA_UPLOADS, relativo);
    await fs.promises.mkdir(path.dirname(destino), { recursive: true });

    // Grava em disco enquanto recebe, contando os bytes.
    const tamanho = await new Promise((resolve, reject) => {
      let total = 0;
      const arquivo = fs.createWriteStream(destino, { flags: 'wx' });

      req.on('data', (pedaco) => {
        total += pedaco.length;
        if (total > LIMITE_BYTES) {
          req.unpipe(arquivo);
          arquivo.destroy();
          reject(Object.assign(new Error('O arquivo passa de 25 MB.'), { httpStatus: 413 }));
        }
      });
      req.on('error', reject);
      arquivo.on('error', reject);
      arquivo.on('finish', () => resolve(total));
      req.pipe(arquivo);
    });

    if (!tamanho) {
      throw Object.assign(new Error('O arquivo está vazio.'), { httpStatus: 400 });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const { rows } = await client.query(
        `INSERT INTO help001.tarefa_arquivos
           (tarefa_id, enviado_por, nome_original, caminho_privado, mime, tamanho_bytes, imagem_inline, codigo)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, codigo, nome_original, mime, tamanho_bytes, criado_em, imagem_inline`,
        [tarefaId, usuario.id, nome, relativo.split(path.sep).join('/'), tipo, tamanho, naConversa,
          codigoAleatorio()]
      );

      // O print da conversa aparece na própria resposta; não vira evento.
      const evento = naConversa ? { rows: [null] } : await client.query(
        `INSERT INTO help001.tarefa_historico (tarefa_id, autor_id, acao, detalhes)
         VALUES ($1, $2, 'ANEXO_ADICIONADO', $3)
         RETURNING id, acao, detalhes, criado_em`,
        [tarefaId, usuario.id, `Anexou o arquivo: ${nome}`]
      );

      await client.query('COMMIT');

      destino = null; // gravado com sucesso: não apagar no finally
      res.status(201).json({
        arquivo: { ...rows[0], enviado_por: usuario.nome },
        evento: evento.rows[0]
      });
    } catch (erro) {
      await client.query('ROLLBACK').catch(() => {});
      throw erro;
    } finally {
      client.release();
    }
  } catch (erro) {
    if (erro.httpStatus) {
      // Avisa o navegador e encerra a conexão em vez de ler o resto do envio.
      res.set('Connection', 'close');
      return res.status(erro.httpStatus).json({ erro: erro.message });
    }
    next(erro);
  } finally {
    if (destino) fs.promises.unlink(destino).catch(() => {});
  }
});

// GET /api/anexos/:id
// GET /api/anexos/:codigo — o código é aleatório (24 letras e números), para
// o endereço não poder ser "adivinhado" trocando um número. Além disso, só
// abre para quem pode ver a tarefa.
router.get('/anexos/:codigo', carregarUsuario, async (req, res, next) => {
  const codigo = String(req.params.codigo || '');
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(codigo)) {
    return res.status(404).json({ erro: 'Arquivo não encontrado.' });
  }

  try {
    const { rows } = await pool.query(
      `SELECT id, tarefa_id, nome_original, caminho_privado, mime, tamanho_bytes
         FROM help001.tarefa_arquivos WHERE codigo = $1`,
      [codigo]
    );
    const arquivo = rows[0];

    if (!arquivo || !(await podeVerTarefa(pool, arquivo.tarefa_id, req.usuarioAtual))) {
      return res.status(404).json({ erro: 'Arquivo não encontrado.' });
    }

    const caminho = path.join(PASTA_UPLOADS, arquivo.caminho_privado);
    // Garante que o caminho salvo não escapa da pasta de uploads.
    if (!caminho.startsWith(PASTA_UPLOADS + path.sep)) {
      return res.status(404).json({ erro: 'Arquivo não encontrado.' });
    }

    try {
      await fs.promises.access(caminho, fs.constants.R_OK);
    } catch {
      return res.status(404).json({ erro: 'Arquivo não encontrado no disco.' });
    }

    const inline = ABRE_NO_NAVEGADOR.has(arquivo.mime) && req.query.baixar !== '1';
    const nomeAscii = arquivo.nome_original.replace(/[^\x20-\x7e]|["\\]/g, '_');

    res.set({
      'Content-Type': arquivo.mime,
      'Content-Length': String(arquivo.tamanho_bytes),
      'Content-Disposition':
        `${inline ? 'inline' : 'attachment'}; filename="${nomeAscii}"; ` +
        `filename*=UTF-8''${encodeURIComponent(arquivo.nome_original)}`,
      'Cache-Control': 'private, max-age=3600',
      // Um PDF ou imagem aberto no navegador não roda script desta origem.
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox"
    });

    fs.createReadStream(caminho)
      .on('error', (erro) => res.destroy(erro))
      .pipe(res);
  } catch (erro) {
    next(erro);
  }
});

module.exports = router;
