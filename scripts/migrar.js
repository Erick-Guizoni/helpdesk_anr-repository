// Aplica as migrações pendentes de sql/migracoes/.
// Uso: npm run migrar
// (O servidor também faz isso sozinho ao iniciar; este comando é para rodar à mão.)

const pool = require('../server/db');
const { aplicarMigracoes } = require('../server/migracoes');

aplicarMigracoes(pool)
  .then((aplicadas) => {
    if (!aplicadas.length) console.log('Banco já está atualizado.');
    for (const nome of aplicadas) console.log(`Aplicado: ${nome}`);
  })
  .catch((erro) => {
    console.error(erro.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
