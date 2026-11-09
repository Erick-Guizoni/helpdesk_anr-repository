// Aplica, em ordem, os arquivos de sql/migracoes/ que ainda não rodaram.
// Usado ao iniciar o servidor (server/index.js) e por "npm run migrar".
//
// O schema inicial (sql/help001.sql) continua sendo aplicado uma vez à mão,
// só na instalação de um banco novo. A partir dele, toda mudança vira um
// arquivo novo em sql/migracoes/, com número na frente: 002_..., 003_..., e
// nunca se edita um arquivo que já rodou.

const fs = require('fs');
const path = require('path');

const PASTA = path.join(__dirname, '..', 'sql', 'migracoes');

async function aplicarMigracoes(pool) {
  const client = await pool.connect();
  const aplicadas = [];

  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS help001.schema_migracoes (
        arquivo text PRIMARY KEY,
        aplicado_em timestamptz NOT NULL DEFAULT now()
      )`);

    // Trava para dois processos não aplicarem a mesma migração ao mesmo tempo.
    await client.query('SELECT pg_advisory_lock(74220001)');

    try {
      const { rows } = await client.query('SELECT arquivo FROM help001.schema_migracoes');
      const feitas = new Set(rows.map((linha) => linha.arquivo));

      const pendentes = fs.readdirSync(PASTA)
        .filter((nome) => /^\d{3}_.+\.sql$/.test(nome))
        .sort()
        .filter((nome) => !feitas.has(nome));

      for (const nome of pendentes) {
        const sql = fs.readFileSync(path.join(PASTA, nome), 'utf8');

        // Cada arquivo roda em sua própria transação: ou aplica inteiro, ou nada.
        try {
          await client.query('BEGIN');
          await client.query(sql);
          await client.query('INSERT INTO help001.schema_migracoes (arquivo) VALUES ($1)', [nome]);
          await client.query('COMMIT');
          aplicadas.push(nome);
        } catch (erro) {
          await client.query('ROLLBACK').catch(() => {});
          throw new Error(`Falha em ${nome}: ${erro.message}`);
        }
      }
    } finally {
      await client.query('SELECT pg_advisory_unlock(74220001)').catch(() => {});
    }
  } finally {
    client.release();
  }

  return aplicadas;
}

module.exports = { aplicarMigracoes };
