// Cria um usuário administrador direto no banco, pelo terminal.
// Uso: npm run criar-admin
// Pensado para o primeiro acesso de uma instalação nova, quando ainda não
// existe nenhum admin para cadastrar pelos menus.

const bcrypt = require('bcrypt');
const readline = require('readline-sync');
const pool = require('../server/db');

// Valores do help001.sql: empresa ANR, setor TI, perfil ADMINISTRADOR.
const EMPRESA_ANR = 99;
const SETOR_TI = 5;
const PERFIL_ADMIN = 1;

async function main() {
  const usuario = readline.question('Usuário para login (ex.: erick.ti): ')
    .trim().toLowerCase();
  const nome = readline.question('Nome completo: ').trim();
  const senha = readline.question('Senha (mínimo 12 caracteres): ', {
    hideEchoBack: true
  });
  const confirmacao = readline.question('Confirme a senha: ', {
    hideEchoBack: true
  });

  if (!/^[a-z0-9._-]+$/.test(usuario) || !nome) {
    throw new Error('Usuário deve ter só letras minúsculas, números, ponto, - ou _; e o nome é obrigatório.');
  }

  if (senha.length < 12 || senha !== confirmacao) {
    throw new Error('A senha precisa ter 12 caracteres ou mais e as duas devem ser iguais.');
  }

  const hash = await bcrypt.hash(senha, 12);

  const { rows } = await pool.query(
    `INSERT INTO help001.usuarios
       (usuario, nome, senha_hash, deve_trocar_senha,
        setor_id, perfil_id, empresa_id)
     VALUES ($1, $2, $3, false, $4, $5, $6)
     RETURNING id`,
    [usuario, nome, hash, SETOR_TI, PERFIL_ADMIN, EMPRESA_ANR]
  );

  console.log(`Administrador criado com id ${rows[0].id}.`);
}

main()
  .catch((erro) => {
    console.error(erro.code === '23505'
      ? 'Já existe um usuário com esse login.'
      : erro.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
