// Auditoria das ações de administração e dos logins.
// registrar() nunca derruba a requisição: se a gravação falhar, só loga.
// auditarAdmin é um middleware: grava depois que a resposta sai com sucesso
// (status < 400), então ação recusada ou com erro não entra no registro.

const pool = require('../db');

const SENSIVEL = /senha|password|token|secret|hash/i;

// Copia o corpo tirando campos sensíveis e limitando o tamanho.
function limpar(valor, profundidade = 0) {
  if (valor === null || valor === undefined) return valor ?? null;
  if (typeof valor === 'string') return valor.length > 300 ? `${valor.slice(0, 300)}…` : valor;
  if (typeof valor !== 'object') return valor;
  if (profundidade > 3) return '…';
  if (Array.isArray(valor)) return valor.slice(0, 50).map((v) => limpar(v, profundidade + 1));
  const saida = {};
  for (const [chave, v] of Object.entries(valor).slice(0, 40)) {
    saida[chave] = SENSIVEL.test(chave) ? '(oculto)' : limpar(v, profundidade + 1);
  }
  return saida;
}

const TABELA_NOME = {
  usuario: ['help001.usuarios', 'nome'],
  empresa: ['help001.empresas', 'nome'],
  setor: ['help001.setores', 'nome'],
  perfil: ['help001.perfis', 'nome'],
  manutencao: ['help001.manutencoes', 'titulo'],
  treinamento: ['help001.treinamentos', 'titulo']
};

async function nomeDoAlvo(tipo, id) {
  const tabela = TABELA_NOME[tipo];
  if (!tabela || !id) return null;
  const { rows } = await pool.query(`SELECT ${tabela[1]} AS nome FROM ${tabela[0]} WHERE id = $1`, [id]);
  return rows[0]?.nome ?? null;
}

async function registrar({ usuarioId = null, acao, alvoTipo = null, alvoId = null, alvoNome = null, detalhe = null, ip = null }) {
  try {
    const nome = alvoNome ?? await nomeDoAlvo(alvoTipo, alvoId);
    await pool.query(
      `INSERT INTO help001.auditoria (usuario_id, acao, alvo_tipo, alvo_id, alvo_nome, detalhe, ip)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [usuarioId, acao, alvoTipo, alvoId, nome ? String(nome).slice(0, 200) : null,
        detalhe && Object.keys(detalhe).length ? JSON.stringify(detalhe) : null, ip ? String(ip).slice(0, 64) : null]
    );
  } catch (erro) {
    console.error('Falha ao gravar auditoria:', erro.message);
  }
}

// [método, caminho (sem /api), ação, tipo do alvo]. :id vira o alvo.
const REGRAS = [
  ['POST', /^\/usuarios$/, 'Cadastrou usuário', 'usuario'],
  ['PATCH', /^\/usuarios\/(\d+)$/, 'Editou usuário', 'usuario'],
  ['PATCH', /^\/usuarios\/(\d+)\/ativo$/, (req) => (req.body?.ativo ? 'Ativou usuário' : 'Desativou usuário'), 'usuario'],
  ['POST', /^\/usuarios\/(\d+)\/resetar-senha$/, 'Redefiniu a senha', 'usuario'],
  ['POST', /^\/usuarios\/(\d+)\/desconectar$/, 'Desconectou de todos os aparelhos', 'usuario'],
  ['POST', /^\/empresas$/, 'Cadastrou empresa', 'empresa'],
  ['PATCH', /^\/empresas\/(\d+)$/, 'Editou empresa', 'empresa'],
  ['POST', /^\/setores$/, 'Cadastrou setor', 'setor'],
  ['PATCH', /^\/setores\/(\d+)$/, 'Editou setor', 'setor'],
  ['POST', /^\/perfis$/, 'Cadastrou perfil', 'perfil'],
  ['PATCH', /^\/perfis\/(\d+)$/, 'Editou perfil', 'perfil'],
  ['POST', /^\/manutencoes$/, 'Agendou manutenção', 'manutencao'],
  ['PATCH', /^\/manutencoes\/(\d+)$/, 'Editou manutenção', 'manutencao'],
  ['POST', /^\/manutencoes\/(\d+)\/cancelar$/, 'Cancelou manutenção', 'manutencao'],
  ['POST', /^\/manutencoes\/(\d+)\/encerrar$/, 'Concluiu manutenção', 'manutencao'],
  ['POST', /^\/treinamentos$/, 'Publicou treinamento', 'treinamento'],
  ['PATCH', /^\/treinamentos\/(\d+)$/, 'Editou treinamento', 'treinamento'],
  ['DELETE', /^\/treinamentos\/(\d+)$/, 'Removeu treinamento', 'treinamento']
];

// Usado em app.use('/api', auditarAdmin): req.path já vem sem o /api.
function auditarAdmin(req, res, next) {
  if (req.method === 'GET') return next();
  const caminho = req.path.replace(/\/+$/, '');
  const regra = REGRAS.find(([metodo, padrao]) => metodo === req.method && padrao.test(caminho));
  if (!regra) return next();

  // Guarda a resposta para descobrir o id do que acabou de ser criado.
  let corpoResposta = null;
  const jsonOriginal = res.json.bind(res);
  res.json = (dados) => { corpoResposta = dados; return jsonOriginal(dados); };
  const corpoPedido = limpar(req.body ?? {});

  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    const [, padrao, acao, tipo] = regra;
    let alvoId = Number(caminho.match(padrao)?.[1]) || null;
    if (!alvoId && corpoResposta) {
      const criado = Object.values(corpoResposta).find((v) => v && typeof v === 'object' && v.id);
      alvoId = Number(criado?.id) || null;
    }
    registrar({
      usuarioId: req.usuarioAtual?.id ?? req.session?.usuarioId ?? null,
      acao: typeof acao === 'function' ? acao(req) : acao,
      alvoTipo: tipo,
      alvoId,
      detalhe: corpoPedido,
      ip: req.ip
    });
  });
  next();
}

module.exports = { registrar, auditarAdmin, limpar };
