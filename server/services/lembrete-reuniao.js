// Aviso 5 minutos antes da reunião.
//
// A cada 20 segundos procura reuniões AGENDADAS que começam nos próximos 5
// minutos e ainda não foram avisadas para esse horário. Avisa o responsável
// e os participantes: grava no sino (vira aviso do Windows) e manda o evento
// "reuniao-lembrete", que abre o aviso na tela com 3 bipes.
//
// O UPDATE ... RETURNING marca e devolve a reunião de uma vez só, então o
// aviso não sai duas vezes (nem com o servidor reiniciando no meio).
// Reunião que muda de horário volta a ser avisada no horário novo.

const pool = require('../db');
const { avisar } = require('./avisos');

const ANTECEDENCIA_MIN = 5;
const INTERVALO_MS = Number(process.env.LEMBRETE_REUNIAO_INTERVALO_MS || 20_000);
const FUSO = /^[A-Za-z]+(\/[A-Za-z_+-]+)+$/.test(process.env.FUSO_HORARIO || '')
  ? process.env.FUSO_HORARIO
  : 'America/Sao_Paulo';

let rodando = false;

async function verificar() {
  if (rodando) return;
  rodando = true;
  try {
    const { rows } = await pool.query(
      `UPDATE help001.reunioes r
          SET lembrete_inicio_em = r.inicio_em
        WHERE r.status = 'AGENDADA'
          AND r.inicio_em > now()
          AND r.inicio_em <= now() + make_interval(mins => $1)
          AND r.lembrete_inicio_em IS DISTINCT FROM r.inicio_em
       RETURNING r.id, r.titulo, r.link, r.responsavel_id,
                 to_char(r.inicio_em AT TIME ZONE '${FUSO}', 'HH24:MI') AS hora_inicio,
                 to_char(r.fim_em AT TIME ZONE '${FUSO}', 'HH24:MI') AS hora_fim,
                 GREATEST(1, ceil(EXTRACT(EPOCH FROM r.inicio_em - now()) / 60))::int AS minutos,
                 ARRAY(SELECT p.usuario_id FROM help001.reuniao_participantes p
                        WHERE p.reuniao_id = r.id) AS participantes`,
      [ANTECEDENCIA_MIN],
    );
    for (const r of rows) {
      const pessoas = [r.responsavel_id, ...r.participantes];
      const quando = r.minutos === 1 ? 'em 1 minuto' : `em ${r.minutos} minutos`;
      await avisar(pessoas, 'reuniao-lembrete', {
        reuniao_id: Number(r.id),
        titulo: r.titulo,
        hora_inicio: r.hora_inicio,
        hora_fim: r.hora_fim,
        link: r.link,
        minutos: r.minutos,
      }, {
        tipo: 'REUNIAO_LEMBRETE',
        mensagem: `Sua reunião "${r.titulo}" começa às ${r.hora_inicio} (${quando}).`,
      });
    }
  } catch (erro) {
    console.error('Erro ao verificar lembretes de reunião:', erro.message);
  } finally {
    rodando = false;
  }
}

let temporizador = null;

function iniciar() {
  if (temporizador) return;
  verificar();
  temporizador = setInterval(verificar, INTERVALO_MS);
  temporizador.unref?.();
}

module.exports = { iniciar, verificar };
