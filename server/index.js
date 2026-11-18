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
    'Referrer-Policy': 'same-origin'
  });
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
  cookie: {
    httpOnly: true,
    sameSite: 'strict',
    secure: false, // HTTP dentro da VPN; mudar para true quando houver HTTPS
    maxAge: 8 * 60 * 60 * 1000
  }
}));

// Toda escrita na API precisa vir do próprio site.
app.use('/api', verificarOrigem);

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
  console.error('Erro na API:', erro);
  if (res.headersSent) return next(erro);
  res.status(500).json({ erro: 'Erro interno do servidor.' });
});

// Antes de abrir as portas, atualiza o banco (sql/migracoes/). Assim uma
// versão nova do código nunca roda com o banco antigo. Se falhar, o servidor
// não sobe: é melhor parar do que responder "Erro interno" em toda tela.
require('./migracoes').aplicarMigracoes(require('./db'))
  .then((aplicadas) => {
    for (const nome of aplicadas) console.log(`Banco atualizado: ${nome}`);

    app.listen(PORT, HOST, () => {
      console.log(`Helpdesk disponível em http://${HOST}:${PORT}`);
      // Relógio das urgências: alerta ao gestor aos 2 min e prazo aos 5 min.
      require('./services/urgencia').iniciar();
      // Tarefas recorrentes: cria as próximas ocorrências.
      require('./services/recorrencia').iniciar();
      // Sino: apaga notificações lidas há mais de 90 dias (uma vez por dia).
      require('./services/avisos').iniciarLimpeza();
    });
  })
  .catch((erro) => {
    console.error('Não foi possível atualizar o banco. O servidor não foi iniciado.');
    console.error(erro.message);
    process.exit(1);
  });
