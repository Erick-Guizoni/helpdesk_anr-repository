// Relógio das tarefas URGENTES.
//
// Regras:
//   - 2 minutos depois que a urgente CHEGA ao responsável (atribuida_em), se
//     ainda não foi resolvida, os gestores do setor dele são avisados (com bipe).
//     Vale também para urgente que ninguém abriu.
//   - Depois que o responsável ABRE a tarefa (aberta_em), ele tem até 5 minutos
//     para resolver. Passou disso, o prazo é marcado como excedido e gestores e
//     responsável são avisados.
// Nada é bloqueado: fica registrado.
//
// O horário vem sempre do banco (now()), nunca do navegador.
// O índice único notificacoes_alerta_unico impede alerta duplicado
// mesmo se o servidor reiniciar no meio de uma verificação.

const pool = require('../db');
const sse = require('./sse');
const { PERFIL } = require('../middleware/auth');

const ALERTA_GESTOR_MIN = 2;
const PRAZO_MIN = 5;
const INTERVALO_MS = Number(process.env.URGENCIA_INTERVALO_MS || 10_000);

// Atribuição urgente "em aberto": a pessoa ainda não concluiu nem repassou.
const ATRIBUICAO_URGENTE_ABERTA = `
      t.prioridade = 'URGENTE'
  AND NOT t.eh_modelo
  AND t.status NOT IN ('CONCLUIDA', 'CANCELADA')
  AND ta.status IN ('PENDENTE', 'EM_ANDAMENTO')`;

// Quem aparece na aba Urgentes de cada pessoa:
//   - as próprias atribuições urgentes em aberto;
//   - para gestor, também as do pessoal do seu setor;
//   - para administrador e perfis que enxergam todos os setores, todas.
function filtroVisibilidade(primeiroParametro) {
  const p = (n) => `$${primeiroParametro + n}`;
  return `(
      ta.usuario_id = ${p(0)}
   OR ${p(1)}::int = ${PERFIL.ADMINISTRADOR}
   OR ${p(3)}::boolean
   OR (${p(1)}::int = ${PERFIL.GESTOR} AND responsavel.setor_id = ${p(2)})
  )`;
}

function parametrosVisibilidade(usuario) {
  return [usuario.id, usuario.perfil_id, usuario.setor_id, usuario.ve_todos_setores === true];
}

async function listarUrgentes(usuario) {
  const { rows } = await pool.query(
    `SELECT
       t.id AS tarefa_id, t.titulo, t.criado_em,
       criador.nome AS autor,
       empresa.nome AS empresa_origem,
       COALESCE(td.assunto_livre, assunto.nome) AS assunto,
       setor.nome AS setor,
       ta.id AS atribuicao_id, ta.status AS status_atribuicao,
       ta.usuario_id, responsavel.nome AS responsavel,
       (ta.usuario_id = $1) AS minha,
       -- Alguém (qualquer responsável) já iniciou o atendimento desta tarefa?
       EXISTS (
         SELECT 1
           FROM help001.tarefa_destinos td2
           JOIN help001.tarefa_atribuicoes ta2 ON ta2.destino_id = td2.id
          WHERE td2.tarefa_id = t.id
            AND ta2.status IN ('EM_ANDAMENTO', 'CONCLUIDA')
       ) AS atendimento_iniciado,
       ta.atribuida_em, ta.aberta_em, ta.alerta_gestor_em,
       ta.prazo_urgente_excedido_em,
       -- Segundos desde a abertura, calculados no banco: o timer da tela
       -- parte daqui e não depende do relógio do computador de ninguém.
       floor(EXTRACT(EPOCH FROM now() - ta.aberta_em))::int AS segundos_abertos,
       -- Tarefa que virou urgente depois de criada: conta de quando virou.
       floor(EXTRACT(EPOCH FROM now() - GREATEST(ta.atribuida_em, t.urgente_desde)))::int AS segundos_atribuidos
     FROM help001.tarefa_atribuicoes ta
     JOIN help001.tarefa_destinos td ON td.id = ta.destino_id
     JOIN help001.tarefas t ON t.id = td.tarefa_id
     JOIN help001.usuarios criador ON criador.id = t.criador_id
     JOIN help001.usuarios responsavel ON responsavel.id = ta.usuario_id
     JOIN help001.empresas empresa ON empresa.id = t.empresa_origem_id
     JOIN help001.setores setor ON setor.id = td.setor_id
     LEFT JOIN help001.assuntos assunto ON assunto.id = td.assunto_id
     WHERE ${ATRIBUICAO_URGENTE_ABERTA}
       AND ${filtroVisibilidade(1)}
     ORDER BY (ta.usuario_id = $1) DESC,
              ta.aberta_em ASC NULLS LAST,
              ta.atribuida_em ASC
     LIMIT 200`,
    parametrosVisibilidade(usuario)
  );

  return rows;
}

async function contarUrgentes(usuario) {
  const { rows } = await pool.query(
    `SELECT COUNT(*) AS total
       FROM help001.tarefa_atribuicoes ta
       JOIN help001.tarefa_destinos td ON td.id = ta.destino_id
       JOIN help001.tarefas t ON t.id = td.tarefa_id
       JOIN help001.usuarios responsavel ON responsavel.id = ta.usuario_id
      WHERE ${ATRIBUICAO_URGENTE_ABERTA}
        AND ${filtroVisibilidade(1)}`,
    parametrosVisibilidade(usuario)
  );
  return rows[0].total;
}

// ---------------------------------------------------------------------------
// Verificação periódica
// ---------------------------------------------------------------------------

// Marca (uma única vez) as atribuições que passaram do limite e devolve
// os dados para os avisos. `coluna` é alerta_gestor_em ou prazo_urgente_excedido_em;
// `desde` é de quando o tempo é contado (atribuida_em ou aberta_em).
async function marcarVencidas(client, coluna, desde, minutos) {
  const { rows } = await client.query(
    `UPDATE help001.tarefa_atribuicoes ta
        SET ${coluna} = now()
       FROM help001.tarefa_destinos td,
            help001.tarefas t,
            help001.usuarios responsavel
      WHERE td.id = ta.destino_id
        AND t.id = td.tarefa_id
        AND responsavel.id = ta.usuario_id
        AND ${ATRIBUICAO_URGENTE_ABERTA}
        AND ta.${desde} IS NOT NULL
        -- Se a tarefa virou urgente depois de criada (Tornar urgente), o
        -- tempo conta de quando virou (GREATEST ignora urgente_desde nulo).
        AND GREATEST(ta.${desde}, t.urgente_desde) <= now() - make_interval(mins => $1)
        AND ta.${coluna} IS NULL
      RETURNING ta.id AS atribuicao_id, t.id AS tarefa_id, t.titulo,
                (ta.aberta_em IS NOT NULL) AS foi_aberta,
                ta.usuario_id, responsavel.nome AS responsavel,
                responsavel.setor_id`,
    [minutos]
  );
  return rows;
}

// Quem é avisado das urgentes paradas: só quem é do MESMO setor do
// responsável e tem perfil GESTOR ou um perfil que enxerga todos os setores
// (ex.: GESTORES GERAL). Um GESTORES GERAL do Financeiro recebe só os alertas
// do Financeiro; o de TI, só os da TI.
async function gestoresDoSetor(client, setorId, exceto) {
  const { rows } = await client.query(
    `SELECT u.id FROM help001.usuarios u
       JOIN help001.usuario_acesso p ON p.usuario_id = u.id
      WHERE u.ativo = true AND u.id <> $2
        AND u.setor_id = $1
        AND (p.eh_gestor OR p.ve_todos_setores)`,
    [setorId, exceto]
  );
  return rows.map((linha) => linha.id);
}

async function notificar(client, usuarioIds, item, tipo, mensagem) {
  for (const usuarioId of usuarioIds) {
    await client.query(
      `INSERT INTO help001.notificacoes
         (usuario_id, tarefa_id, atribuicao_id, tipo, mensagem)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (usuario_id, atribuicao_id, tipo)
         WHERE atribuicao_id IS NOT NULL
           AND tipo IN ('URGENTE_2_MIN', 'URGENTE_5_MIN')
       DO NOTHING`,
      [usuarioId, item.tarefa_id, item.atribuicao_id, tipo, mensagem]
    );
  }
}

async function registrarHistorico(client, item, acao, detalhes) {
  await client.query(
    `INSERT INTO help001.tarefa_historico
       (tarefa_id, autor_id, atribuicao_id, acao, detalhes)
     VALUES ($1, NULL, $2, $3, $4)`,
    [item.tarefa_id, item.atribuicao_id, acao, detalhes]
  );
}

let verificando = false;

async function verificar() {
  if (verificando) return; // a rodada anterior ainda não terminou
  verificando = true;

  const avisos = [];
  let client;

  try {
    // Dentro do try: se o banco cair, a trava "verificando" é liberada no
    // finally e a próxima rodada tenta de novo (antes ficava travada para sempre).
    client = await pool.connect();
    await client.query('BEGIN');

    // 2 minutos desde que chegou: avisa os gestores do setor do responsável.
    for (const item of await marcarVencidas(client, 'alerta_gestor_em', 'atribuida_em', ALERTA_GESTOR_MIN)) {
      const gestores = await gestoresDoSetor(client, item.setor_id, item.usuario_id);
      const mensagem = item.foi_aberta
        ? `Urgente #${item.tarefa_id} com ${item.responsavel} há ${ALERTA_GESTOR_MIN} minutos sem solução.`
        : `Urgente #${item.tarefa_id} chegou para ${item.responsavel} há ${ALERTA_GESTOR_MIN} minutos e ainda não foi aberta.`;

      await notificar(client, gestores, item, 'URGENTE_2_MIN', mensagem);
      await registrarHistorico(client, item, 'ALERTA_GESTOR',
        gestores.length
          ? `${ALERTA_GESTOR_MIN} minutos sem solução${item.foi_aberta ? '' : ' (ainda não aberta)'}: gestor do setor avisado.`
          : `${ALERTA_GESTOR_MIN} minutos sem solução (setor sem gestor cadastrado).`);

      avisos.push({ para: gestores, evento: 'urgente-alerta', item, mensagem });
    }

    // 5 minutos: prazo excedido, avisa gestores e o próprio responsável.
    for (const item of await marcarVencidas(client, 'prazo_urgente_excedido_em', 'aberta_em', PRAZO_MIN)) {
      const gestores = await gestoresDoSetor(client, item.setor_id, item.usuario_id);
      const mensagem =
        `Urgente #${item.tarefa_id} passou de ${PRAZO_MIN} minutos com ${item.responsavel}.`;

      await notificar(client, [...gestores, item.usuario_id], item, 'URGENTE_5_MIN', mensagem);
      await registrarHistorico(client, item, 'PRAZO_URGENTE_EXCEDIDO',
        `Prazo de ${PRAZO_MIN} minutos excedido.`);

      avisos.push({ para: [...gestores, item.usuario_id], evento: 'urgente-excedido', item, mensagem });
    }

    await client.query('COMMIT');
  } catch (erro) {
    await client?.query('ROLLBACK').catch(() => {});
    console.error('Erro ao verificar urgências:', erro.message);
    return;
  } finally {
    client?.release();
    verificando = false;
  }

  // Avisos em tempo real só depois do COMMIT.
  for (const aviso of avisos) {
    sse.enviar(aviso.para, aviso.evento, {
      tarefa_id: aviso.item.tarefa_id,
      titulo: aviso.item.titulo,
      responsavel: aviso.item.responsavel,
      mensagem: aviso.mensagem
    });
  }
}

let temporizador = null;

function iniciar() {
  if (temporizador) return;
  temporizador = setInterval(verificar, INTERVALO_MS);
  temporizador.unref?.();
  verificar();
}

module.exports = {
  iniciar,
  verificar,
  listarUrgentes,
  contarUrgentes,
  ALERTA_GESTOR_MIN,
  PRAZO_MIN
};
