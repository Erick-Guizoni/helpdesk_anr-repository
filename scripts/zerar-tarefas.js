// Zera as tarefas para começar do início (ex.: depois da fase de testes).
// Uso: zerar-tarefas.bat (faz backup e pergunta antes) ou
//      node scripts/zerar-tarefas.js            (pergunta aqui)
//      node scripts/zerar-tarefas.js --confirmado [--reunioes]   (sem perguntas)
// Tudo o que acontece fica registrado em logs/zerar-tarefas.log.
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
const PASTA_LOGS = path.join(__dirname, '..', 'logs');

function registrar(texto) {
  console.log(texto);
  try {
    fs.mkdirSync(PASTA_LOGS, { recursive: true });
    const agora = new Date().toLocaleString('pt-BR');
    fs.appendFileSync(path.join(PASTA_LOGS, 'zerar-tarefas.log'), `${agora}  ${texto}\n`);
  } catch { /* o log é só ajuda; não impede a limpeza */ }
}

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
  const confirmado = process.argv.includes('--confirmado');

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

  registrar(`Antes: ${contagem.tarefas} tarefas, ${contagem.anexos} anexos, ${contagem.reunioes} reuniões (banco ${contagem.banco})`);

  let reunioes;
  if (confirmado) {
    reunioes = process.argv.includes('--reunioes');
  } else {
    // Só abre o teclado se for perguntar (e fecha logo depois), para o
    // programa nunca ficar parado esperando caso dê erro.
    const entrada = criarPerguntas();
    reunioes = /^s/i.test((await entrada.perguntar('Apagar também as reuniões? (S/N) ')).trim());
    const confirmacao = (await entrada.perguntar('Isto não tem volta. Digite ZERAR para confirmar: ')).trim();
    entrada.fechar();
    if (confirmacao.toUpperCase() !== 'ZERAR') {
      registrar(`Cancelado (resposta: "${confirmacao}"). Nada foi apagado.`);
      return;
    }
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

  const { rows: [depois] } = await pool.query('SELECT COUNT(*) AS tarefas FROM help001.tarefas');
  console.log('');
  registrar(`Pronto. Restam ${depois.tarefas} tarefas; a próxima será a #1.`);
  registrar(`Notificações apagadas${reunioes ? ', reuniões apagadas' : ''}; ${arquivos} item(ns) removidos da pasta de anexos.`);
  console.log('Peça para todos atualizarem a página (Ctrl+F5).');
}

main()
  .catch((erro) => {
    registrar(`ERRO: ${erro.message}`);
    process.exitCode = 1;
  })
  .finally(() => pool.end().finally(() => process.exit()));
