// Avisos para as pessoas: grava no sino de notificações E manda em tempo real.
//
// Quem está com o app aberto recebe o evento SSE na hora. Quem está com o
// app fechado encontra o aviso no sino (help001.notificacoes) quando entrar.
// Gravar o aviso nunca derruba a operação principal: se der erro, só registra no log.

const pool = require('../db');
const sse = require('./sse');

// Tipos usados no sino (a tela escolhe ícone e cor por eles).
const TIPO = {
  TAREFA_NOVA: 'TAREFA_NOVA',
  URGENTE_NOVA: 'URGENTE_NOVA',
  MENSAGEM: 'MENSAGEM',
  MENCAO: 'MENCAO',
  TAREFA_CONCLUIDA: 'TAREFA_CONCLUIDA',
  TAREFA_REABERTA: 'TAREFA_REABERTA',
  TAREFA_EDITADA: 'TAREFA_EDITADA',
  TAREFA_REMOVIDA: 'TAREFA_REMOVIDA',
  TAREFA_CANCELADA: 'TAREFA_CANCELADA',
  PRAZO_ALTERADO: 'PRAZO_ALTERADO',
  PRAZO_SOLICITADO: 'PRAZO_SOLICITADO',
  PRAZO_ACEITO: 'PRAZO_ACEITO',
  PRAZO_RECUSADO: 'PRAZO_RECUSADO',
  CHECKLIST_VINCULADO: 'CHECKLIST_VINCULADO',
  REUNIAO_NOVA: 'REUNIAO_NOVA',
  REUNIAO_CANCELADA: 'REUNIAO_CANCELADA',
  REUNIAO_ALTERADA: 'REUNIAO_ALTERADA',
  REUNIAO_LEMBRETE: 'REUNIAO_LEMBRETE', // gravado por services/lembrete-reuniao.js
  MANUTENCAO: 'MANUTENCAO' // manutenção programada (services/manutencao.js)
  // URGENTE_2_MIN e URGENTE_5_MIN são gravados por services/urgencia.js
};

const DIAS_GUARDAR_LIDAS = 90;

function idsUnicos(lista) {
  return [...new Set(lista.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))];
}

// avisar([ids], 'tarefa-nova', { ...dados do SSE }, { tipo, mensagem, tarefa_id })
async function avisar(usuarioIds, evento, dados, notificacao) {
  const ids = idsUnicos(usuarioIds);
  if (!ids.length) return;

  if (notificacao) {
    try {
      await pool.query(
        `INSERT INTO help001.notificacoes (usuario_id, tarefa_id, tipo, mensagem)
         SELECT unnest($1::bigint[]), $2, $3, $4`,
        [ids, notificacao.tarefa_id ?? null, notificacao.tipo, String(notificacao.mensagem).slice(0, 500)]
      );
    } catch (erro) {
      console.error('Não foi possível gravar a notificação:', erro.message);
    }
  }

  sse.enviar(ids, evento, dados);
}

// Apaga notificações já lidas há mais de 90 dias, para a tabela não crescer sem fim.
async function limparAntigas() {
  try {
    await pool.query(
      `DELETE FROM help001.notificacoes
        WHERE lida_em IS NOT NULL
          AND lida_em < now() - make_interval(days => $1)`,
      [DIAS_GUARDAR_LIDAS]
    );
  } catch (erro) {
    console.error('Erro ao limpar notificações antigas:', erro.message);
  }
}

let temporizador = null;

function iniciarLimpeza() {
  if (temporizador) return;
  limparAntigas();
  temporizador = setInterval(limparAntigas, 24 * 60 * 60 * 1000);
  temporizador.unref?.();
}

module.exports = { avisar, iniciarLimpeza, TIPO };
