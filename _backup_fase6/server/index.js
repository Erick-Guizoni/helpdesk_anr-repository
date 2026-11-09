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
app.use('/api', require('./routes/anexos'));

// Rota de API inexistente responde JSON, não a página HTML.
app.use('/api', (req, res) => {
  res.status(404).json({ erro: 'Rota não encontrada.' });
});

app.use(express.static(path.join(__dirname, '..', 'public')));

app.use((erro, req, res, next) => {
  console.error('Erro na API:', erro);
  if (res.headersSent) return next(erro);
  res.status(500).json({ erro: 'Erro interno do servidor.' });
});

app.listen(PORT, HOST, () => {
  console.log(`Helpdesk disponível em http://${HOST}:${PORT}`);
  // Relógio das urgências: alerta ao gestor aos 2 min e prazo aos 5 min.
  require('./services/urgencia').iniciar();
});
