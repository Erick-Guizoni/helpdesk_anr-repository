// Manutenções programadas.
//
// - Guarda em memória a manutenção em andamento (consultada a cada 20 s e
//   logo depois de qualquer mudança), para o bloqueio da API não precisar ir
//   ao banco em toda requisição.
// - Enquanto ela está em andamento, quem não é administrador recebe 503
//   (codigo MANUTENCAO) na API e a tela mostra o robô ferreiro.
// - Avisa todos os usuários ativos: ao agendar (sino + Windows), 15 minutos
//   antes de começar, e manda "manutencao-atualizada" para as telas abertas
//   quando começa, termina, é cancelada ou encerrada antes.

const pool = require('../db');
const sse = require('./sse');
const { avisar, TIPO } = require('./avisos');

const INTERVALO_MS = Number(process.env.MANUTENCAO_INTERVALO_MS || 20_000);
const AVISO_ANTES_MIN = 15;
const FUSO = /^[A-Za-z]+(\/[A-Za-z_+-]+)+$/.test(process.env.FUSO_HORARIO || '')
  ? process.env.FUSO_HORARIO
  : 'America/Sao_Paulo';

// Campos prontos para a tela (datas e horas no fuso da empresa).
const CAMPOS = `m.id, m.titulo, m.descricao, m.inicio_em, m.fim_em, m.criado_em,
  m.cancelada_em, m.encerrada_em,
  COALESCE(m.encerrada_em, m.fim_em) AS termina_em,
  to_char(m.inicio_em AT TIME ZONE '${FUSO}', 'DD/MM/YYYY') AS data_inicio,
  to_char(m.inicio_em AT TIME ZONE '${FUSO}', 'HH24:MI') AS hora_inicio,
  to_char(m.fim_em AT TIME ZONE '${FUSO}', 'DD/MM/YYYY') AS data_fim,
  to_char(m.fim_em AT TIME ZONE '${FUSO}', 'HH24:MI') AS hora_fim,
  to_char(m.inicio_em AT TIME ZONE '${FUSO}', 'YYYY-MM-DD') AS data_inicio_iso,
  to_char(m.fim_em AT TIME ZONE '${FUSO}', 'YYYY-MM-DD') AS data_fim_iso,
  to_char(m.encerrada_em AT TIME ZONE '${FUSO}', 'DD/MM/YYYY HH24:MI') AS encerrada_as,
  to_char(m.cancelada_em AT TIME ZONE '${FUSO}', 'DD/MM/YYYY HH24:MI') AS cancelada_as,
  criador.nome AS criado_por_nome,
  CASE
    WHEN m.cancelada_em IS NOT NULL THEN 'CANCELADA'
    WHEN m.encerrada_em IS NOT NULL AND m.encerrada_em <= now() THEN 'CONCLUIDA'
    WHEN now() >= COALESCE(m.encerrada_em, m.fim_em) THEN 'CONCLUIDA'
    WHEN now() >= m.inicio_em THEN 'EM_ANDAMENTO'
    ELSE 'AGENDADA'
  END AS situacao`;
const JUNCOES = 'JOIN help001.usuarios criador ON criador.id = m.criado_por';
const VALIDA = 'm.cancelada_em IS NULL';

let ativa = null;      // manutenção em andamento (ou null)
let rodando = false;

function emAndamento() { return ativa; }

async function buscarAtiva(db = pool) {
  const { rows } = await db.query(
    `SELECT ${CAMPOS} FROM help001.manutencoes m ${JUNCOES}
      WHERE ${VALIDA} AND m.inicio_em <= now() AND now() < COALESCE(m.encerrada_em, m.fim_em)
      ORDER BY m.inicio_em LIMIT 1`);
  return rows[0] ?? null;
}

// Próxima manutenção agendada (ainda não começou).
async function buscarProxima(db = pool) {
  const { rows } = await db.query(
    `SELECT ${CAMPOS} FROM help001.manutencoes m ${JUNCOES}
      WHERE ${VALIDA} AND m.inicio_em > now()
      ORDER BY m.inicio_em LIMIT 1`);
  return rows[0] ?? null;
}

async function usuariosAtivos() {
  const { rows } = await pool.query('SELECT id FROM help001.usuarios WHERE ativo');
  return rows.map((linha) => Number(linha.id));
}

function periodo(m) {
  return m.data_inicio === m.data_fim
    ? `${m.data_inicio} das ${m.hora_inicio} às ${m.hora_fim}`
    : `de ${m.data_inicio} ${m.hora_inicio} até ${m.data_fim} ${m.hora_fim}`;
}

// Todas as telas abertas reconsultam (banner, robô).
function avisarTelas() {
  sse.enviar(sse.usuariosConectados(), 'manutencao-atualizada', {});
}

// Recalcula a manutenção em andamento; avisa as telas quando muda.
async function atualizar() {
  const anterior = ativa?.id ?? null;
  ativa = await buscarAtiva();
  if ((ativa?.id ?? null) !== anterior) avisarTelas();
  return ativa;
}

async function verificar() {
  if (rodando) return;
  rodando = true;
  try {
    await atualizar();
    // Aviso 15 minutos antes (uma vez por horário de início).
    const { rows } = await pool.query(
      `UPDATE help001.manutencoes m SET aviso_antes_inicio = m.inicio_em
         FROM help001.usuarios criador
        WHERE criador.id = m.criado_por AND ${VALIDA}
          AND m.inicio_em > now() AND m.inicio_em <= now() + make_interval(mins => $1)
          AND m.aviso_antes_inicio IS DISTINCT FROM m.inicio_em
       RETURNING ${CAMPOS}`, [AVISO_ANTES_MIN]);
    for (const m of rows) {
      await avisar(await usuariosAtivos(), 'manutencao-atualizada', {}, {
        tipo: TIPO.MANUTENCAO,
        mensagem: `Manutenção às ${m.hora_inicio}: o sistema ficará indisponível ${periodo(m)}. Salve o que estiver fazendo.`,
      });
    }
  } catch (erro) {
    console.error('Erro ao verificar manutenções:', erro.message);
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

module.exports = {
  iniciar, atualizar, emAndamento, buscarAtiva, buscarProxima, usuariosAtivos,
  periodo, avisarTelas, CAMPOS, JUNCOES, FUSO,
};
