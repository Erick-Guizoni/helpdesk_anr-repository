// Zera as tarefas para começar do início (ex.: depois da fase de testes).
// Uso: zerar-tarefas.bat (faz backup antes) ou "node scripts/zerar-tarefas.js".
//
// APAGA: todas as tarefas e tudo ligado a elas (destinos, responsáveis,
//        checklists, respostas, histórico, anexos, recorrências), as
//        notificações do sino e, se você confirmar, as reuniões.
//        A numeração volta para #1.
// MANTÉM: usuários, senhas, empresas, setores, assuntos e responsáveis.

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const pool = require('../server/db');

const PASTA_UPLOADS = path.join(__dirname, '..', 'server', 'uploads');

// Lê as respostas uma a uma (funciona digitando ou com as respostas coladas).
function criarPerguntas() {
  const entrada = readline.createInterface({ input: process.stdin, output: process.stdout });
  const linhas = [];
  const esperando = [];
  entrada.on('line', (linha) => (esperando.length ? esperando.shift()(linha) : linhas.push(linha)));
  entrada.on('close', () => { while (esperando.length) esperando.shift()(''); });
  return {
    perguntar(texto) {
      process.stdout.write(texto);
      return linhas.length ? Promise.resolve(linhas.shift()) : new Promise((r) => esperando.push(r));
    },
    fechar() { entrada.close(); }
  };
}

async function main() {
  const entrada = criarPerguntas();

  const { rows: [contagem] } = await pool.query(
    `SELECT (SELECT COUNT(*) FROM help001.tarefas) AS tarefas,
            (SELECT COUNT(*) FROM help001.tarefa_arquivos) AS anexos,
            (SELECT COUNT(*) FROM help001.reunioes) AS reunioes,
            (SELECT COUNT(*) FROM help001.notificacoes) AS notificacoes,
            current_database() AS banco`
  );

  console.log('');
  console.log(`Banco: ${contagem.banco}`);
  console.log(`  ${contagem.tarefas} tarefas, ${contagem.anexos} anexos, ` +
              `${contagem.reunioes} reuniões, ${contagem.notificacoes} notificações`);
  console.log('');
  console.log('Usuários, empresas, setores e assuntos NÃO são apagados.');
  console.log('');

  const reunioes = (await entrada.perguntar('Apagar também as reuniões? (S/N) ')).trim().toUpperCase() === 'S';
  const confirmacao = (await entrada.perguntar('Isto não tem volta. Digite ZERAR para confirmar: ')).trim();
  entrada.fechar();

  if (confirmacao !== 'ZERAR') {
    console.log('Cancelado. Nada foi apagado.');
    return;
  }

  const tabelas = ['help001.tarefas', 'help001.notificacoes'];
  if (reunioes) tabelas.push('help001.reunioes');

  // CASCADE leva junto as tabelas filhas (destinos, atribuições, checklist,
  // arquivos, histórico, leituras, mensagens, recorrências, participantes).
  // RESTART IDENTITY faz a próxima tarefa ser a #1.
  await pool.query(`TRUNCATE ${tabelas.join(', ')} RESTART IDENTITY CASCADE`);

  // Arquivos dos anexos no disco.
  let arquivos = 0;
  if (fs.existsSync(PASTA_UPLOADS)) {
    for (const nome of fs.readdirSync(PASTA_UPLOADS)) {
      if (nome === '.gitkeep') continue;
      fs.rmSync(path.join(PASTA_UPLOADS, nome), { recursive: true, force: true });
      arquivos++;
    }
  }

  console.log('');
  console.log('Pronto. Tarefas zeradas; a próxima será a #1.');
  console.log(`Notificações apagadas${reunioes ? ', reuniões apagadas' : ''}; ${arquivos} item(ns) removidos da pasta de anexos.`);
  console.log('Peça para todos atualizarem a página (Ctrl+F5).');
}

main()
  .catch((erro) => {
    console.error('Erro:', erro.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
