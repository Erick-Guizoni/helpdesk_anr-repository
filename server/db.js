require('dotenv').config();

const { Pool, types } = require('pg');

// O PostgreSQL envia bigint (tipo 20) como texto para não perder precisão.
// Os IDs deste sistema cabem com folga em um Number do JavaScript, então
// convertemos aqui. Sem isso, comparações como id === req.session.usuarioId
// comparam 5 com "5" e nunca são verdadeiras.
types.setTypeParser(20, (valor) => Number(valor));

const pool = new Pool({
  host: process.env.PGHOST,
  port: Number(process.env.PGPORT || 5432),
  database: process.env.PGDATABASE,
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD
});

// Uma conexão ociosa derrubada pelo servidor do banco emite 'error' no pool.
// Sem este handler, o evento derruba o processo Node inteiro.
pool.on('error', (erro) => {
  console.error('Erro em conexão ociosa do PostgreSQL:', erro.message);
});

module.exports = pool;
