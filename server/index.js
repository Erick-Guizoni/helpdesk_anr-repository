require('dotenv').config();

const express = require('express');
const session = require('express-session');
const connectPgSimple = require('connect-pg-simple');
const path = require('path');
const pool = require('./db');
const { exigirLogin } = require('./middleware/auth');
const { verificarOrigem } = require('./middleware/origem');
const auth = require('./routes/auth');

const app = express();
const PgSession = connectPgSimple(session);

// HOST e PORT vêm do .env. O padrão mantém o IP usado até agora.
const HOST = process.env.HOST || '192.168.0.162';
const PORT = Number(process.env.PORT || 3000);

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  throw new Error('Defina SESSION_SECRET com pelo menos 32 caracteres no .env');
}

app.disable('x-powered-by');

// Atrás do IIS (ou outro proxy), o IP de quem acessa vem no cabeçalho
// X-Forwarded-For. TRUST_PROXY=loopback confia só no proxy da própria
// máquina; sem isso, todo mundo pareceria ter o IP do servidor e o limite
// de tentativas de login bloquearia a empresa inteira de uma vez.
if (process.env.TRUST_PROXY) {
  app.set('trust proxy', process.env.TRUST_PROXY);
}

// Cabeçalhos básicos de segurança, sem depender de pacote extra.
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()'
  });
  // CSP: só scripts, estilos, imagens e conexões do próprio site (segunda
  // barreira contra XSS). Downloads de anexos têm a própria CSP (mais rígida).
  if (!res.get('Content-Security-Policy')) {
    res.set('Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; media-src 'self' blob:; " +
      "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
  }
  next();
});

app.use(express.json({ limit: '100kb' }));

app.use(session({
  store: new PgSession({
    pool,
    schemaName: 'help001',
    createTableIfMissing: true
  }),
  name: 'helpdesk.sid',
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  // Login que se renova com o uso: cada acesso empurra o vencimento para
  // frente (cookie e registro no banco). Quem usa o sistema não é
  // desconectado; a sessão só cai depois de 13 anos sem nenhum acesso,
  // ou ao clicar em Sair, trocar de conta ou ter o usuário desativado.
  rolling: true,
  cookie: {
    httpOnly: true,
    sameSite: 'strict',
    secure: false, // HTTP dentro da VPN; mudar para true quando houver HTTPS
    // 13 anos. O Chrome/Edge limita o cookie a 400 dias, mas como ele é
    // renovado a cada acesso isso não chega a valer na prática.
    maxAge: 13 * 365 * 24 * 60 * 60 * 1000
  }
}));

// Respostas da API nunca ficam guardadas em cache (navegador ou IIS/ARR):
// sem isto, um proxy pode entregar a resposta de uma pessoa para outra.
// O cabeçalho X-Helpdesk-Usuario diz de quem é a sessão. A tela manda de
// volta o usuário com que foi aberta; se o cookie mudou (outra conta entrou
// neste navegador, em outra aba), a escrita é recusada em vez de ser gravada
// em nome da pessoa errada, e a tela recarrega.
const ESCRITA = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
app.use('/api', (req, res, next) => {
  res.set({ 'Cache-Control': 'no-store, private', Pragma: 'no-cache', Vary: 'Cookie' });
  const daSessao = req.session?.usuarioId ? String(req.session.usuarioId) : '';
  if (daSessao) res.set('X-Helpdesk-Usuario', daSessao);
  const daTela = req.get('X-Helpdesk-Usuario');
  if (daTela && daSessao && daTela !== daSessao && ESCRITA.has(req.method) &&
      !req.path.startsWith('/auth/')) {
    return res.status(409).json({
      erro: 'Outra conta entrou neste navegador. A tela vai recarregar com a conta atual.',
      codigo: 'CONTA_TROCADA'
    });
  }
  next();
});

// Toda escrita na API precisa vir do próprio site.
app.use('/api', verificarOrigem);

// Manutenção em andamento: só administradores usam o sistema. Os demais
// recebem 503 (codigo MANUTENCAO) e a tela mostra o robô ferreiro. Login,
// "quem sou eu", eventos e a consulta da manutenção continuam liberados.
const manutencao = require('./services/manutencao');
const LIVRE_NA_MANUTENCAO = /^\/(auth\/|me$|eventos|manutencoes\/ativa$)/;
app.use('/api', async (req, res, next) => {
  const ativa = manutencao.emAndamento();
  if (!ativa || LIVRE_NA_MANUTENCAO.test(req.path) || !req.session?.usuarioId) return next();
  try {
    const { rows } = await require('./db').query(
      `SELECT u.perfil_id, a.eh_admin FROM help001.usuarios u
         JOIN help001.usuario_acesso a ON a.usuario_id = u.id WHERE u.id = $1`,
      [req.session.usuarioId]);
    if (rows[0] && (rows[0].perfil_id === 1 || rows[0].eh_admin)) return next();
    res.status(503).json({
      erro: `Sistema em manutenção até ${ativa.hora_fim}. Lembre-se: manutenções são necessárias.`,
      codigo: 'MANUTENCAO',
      manutencao: ativa
    });
  } catch (erro) {
    next(erro);
  }
});

// Registra na auditoria as ações de administração que deram certo.
app.use('/api', require('./services/auditoria').auditarAdmin);

app.use('/api/auth', auth.router);
app.get('/api/me', exigirLogin, auth.me);
app.use('/api/usuarios', require('./routes/usuarios'));
app.use('/api/tarefas', require('./routes/tarefas'));
app.use('/api/painel', require('./routes/painel'));
app.use('/api/eventos', require('./routes/eventos'));
app.use('/api/notificacoes', require('./routes/notificacoes'));
app.use('/api/reunioes', require('./routes/reunioes'));
app.use('/api/consulta', require('./routes/consulta'));
app.use('/api/empresas', require('./routes/empresas'));
app.use('/api/setores', require('./routes/setores'));
app.use('/api/perfis', require('./routes/perfis'));
app.use('/api/manutencoes', require('./routes/manutencoes').router);
app.use('/api/auditoria', require('./routes/auditoria'));
app.use('/api/treinamentos', require('./routes/treinamentos'));
app.use('/api', require('./routes/anexos'));

// Rota de API inexistente responde JSON, não a página HTML.
app.use('/api', (req, res) => {
  res.status(404).json({ erro: 'Rota não encontrada.' });
});

// Endereços limpos: o sistema abre em "/" e o login em "/login".
// Os nomes antigos (/app.html e /login.html) continuam funcionando,
// mas redirecionam, para favoritos e atalhos antigos não quebrarem.
const PUBLICO = path.join(__dirname, '..', 'public');
app.get('/', (req, res) => res.sendFile(path.join(PUBLICO, 'app.html')));
app.get('/login', (req, res) => res.sendFile(path.join(PUBLICO, 'login.html')));
app.get('/app.html', (req, res) => res.redirect(301, '/'));
app.get('/login.html', (req, res) => res.redirect(301, '/login'));

app.use(express.static(PUBLICO, { index: false }));

app.use((erro, req, res, next) => {
  if (res.headersSent) return next(erro);
  // Corpo da requisição malformado ou grande demais: erro de quem enviou.
  if (erro.type === 'entity.parse.failed') return res.status(400).json({ erro: 'Dados inválidos.' });
  if (erro.type === 'entity.too.large') return res.status(413).json({ erro: 'Dados grandes demais.' });
  console.error('Erro na API:', erro);
  res.status(500).json({ erro: 'Erro interno do servidor.' });
});

// Antes de abrir as portas, atualiza o banco (sql/migracoes/). Assim uma
// versão nova do código nunca roda com o banco antigo. Se falhar, o servidor
// não sobe: é melhor parar do que responder "Erro interno" em toda tela.
require('./migracoes').aplicarMigracoes(require('./db'))
  .then((aplicadas) => {
    for (const nome of aplicadas) console.log(`Banco atualizado: ${nome}`);

    const servidor = app.listen(PORT, HOST, () => {
      console.log(`Helpdesk disponível em http://${HOST}:${PORT}`);
      // Relógio das urgências: alerta ao gestor aos 2 min e prazo aos 5 min.
      require('./services/urgencia').iniciar();
      // Tarefas recorrentes: cria as próximas ocorrências.
      require('./services/recorrencia').iniciar();
      // Sino: apaga notificações lidas há mais de 90 dias (uma vez por dia).
      require('./services/avisos').iniciarLimpeza();
      // Reuniões: aviso com bipes 5 minutos antes de começar.
      require('./services/lembrete-reuniao').iniciar();
      // Manutenções programadas: bloqueio, avisos e início/fim nas telas.
      manutencao.iniciar();
    });
    // O Node corta, por padrão, requisições que levam mais de 5 min para
    // chegar inteiras. Um vídeo grande dos Treinamentos pela VPN pode levar
    // mais: o envio tem até 1 hora (igual ao tempo do proxy do IIS).
    servidor.requestTimeout = 60 * 60 * 1000;
  })
  .catch((erro) => {
    console.error('Não foi possível atualizar o banco. O servidor não foi iniciado.');
    console.error(erro.message);
    process.exit(1);
  });
