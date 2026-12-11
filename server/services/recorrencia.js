// Tarefas recorrentes.
//
// A tarefa criada com recorrência é a "modelo" e também a 1ª ocorrência.
// Este serviço cria as próximas, copiando título, descrição, prioridade,
// destinos, responsáveis ativos e checklist (desmarcado).
//
// Dois modos:
//   POR_DATA     cria a próxima quando chega a data (ex.: todo dia 5).
//                Se o servidor ficou desligado, cria só a mais recente,
//                para não despejar uma pilha de tarefas atrasadas.
//   AO_CONCLUIR  cria a próxima logo que a última ocorrência é concluída.
//
// Termina por data (termina_em), por número de vezes (max_ocorrencias)
// ou quando alguém para a recorrência.

const pool = require('../db');
const { avisar, TIPO } = require('./avisos');

const FUSO = /^[A-Za-z]+(\/[A-Za-z_+-]+)+$/.test(process.env.FUSO_HORARIO || '')
  ? process.env.FUSO_HORARIO
  : 'America/Sao_Paulo';
const INTERVALO_MS = Number(process.env.RECORRENCIA_INTERVALO_MS || 60_000);

const FREQUENCIAS = new Set(['DIARIA', 'SEMANAL', 'MENSAL', 'ANUAL']);
const MODOS = new Set(['POR_DATA', 'AO_CONCLUIR']);

// ---------------------------------------------------------------------------
// Datas como texto 'YYYY-MM-DD', calculadas em UTC para não sofrer com fuso.
// ---------------------------------------------------------------------------
function paraData(texto) {
  const [ano, mes, dia] = texto.split('-').map(Number);
  return new Date(Date.UTC(ano, mes - 1, dia));
}

function paraTexto(data) {
  return data.toISOString().slice(0, 10);
}

function ultimoDiaDoMes(ano, mesZeroBase) {
  return new Date(Date.UTC(ano, mesZeroBase + 1, 0)).getUTCDate();
}

// Próxima data a partir de `base`. No mensal e anual, mantém o dia original
// (diaMes); se o mês não tiver esse dia (31, 29/02), usa o último dia do mês.
// Na diária, `dias` (0 = domingo ... 6 = sábado) limita os dias da semana:
// ex.: [1,2,3,4,5] pula sábado e domingo.
function proximaData(base, frequencia, intervalo, diaMes, dias = null) {
  const data = paraData(base);

  if (frequencia === 'DIARIA' && Array.isArray(dias) && dias.length && dias.length < 7) {
    const permitidos = new Set(dias.map(Number));
    do {
      data.setUTCDate(data.getUTCDate() + 1);
    } while (!permitidos.has(data.getUTCDay()));
    return paraTexto(data);
  }

  if (frequencia === 'DIARIA') {
    data.setUTCDate(data.getUTCDate() + intervalo);
    return paraTexto(data);
  }
  if (frequencia === 'SEMANAL') {
    data.setUTCDate(data.getUTCDate() + 7 * intervalo);
    return paraTexto(data);
  }

  const meses = frequencia === 'MENSAL' ? intervalo : 12 * intervalo;
  const total = data.getUTCMonth() + meses;
  const ano = data.getUTCFullYear() + Math.floor(total / 12);
  const mes = total % 12;
  const dia = Math.min(diaMes ?? data.getUTCDate(), ultimoDiaDoMes(ano, mes));
  return paraTexto(new Date(Date.UTC(ano, mes, dia)));
}

// Valida o bloco "recorrencia" enviado na criação da tarefa.
// Devolve { dados } pronto para gravar, ou { erro }.
function validarRecorrencia(entrada, base) {
  if (entrada == null) return { dados: null };
  if (typeof entrada !== 'object') return { erro: 'Recorrência inválida.' };

  const frequencia = entrada.frequencia;
  const intervalo = Number(entrada.intervalo ?? 1);
  const modo = entrada.modo ?? 'POR_DATA';
  const terminaEm = entrada.termina_em || null;
  const maxOcorrencias = entrada.max_ocorrencias == null || entrada.max_ocorrencias === ''
    ? null : Number(entrada.max_ocorrencias);

  if (!FREQUENCIAS.has(frequencia)) return { erro: 'Escolha a frequência da recorrência.' };
  if (!Number.isInteger(intervalo) || intervalo < 1 || intervalo > 365) {
    return { erro: 'O intervalo da recorrência vai de 1 a 365.' };
  }
  if (!MODOS.has(modo)) return { erro: 'Modo de recorrência inválido.' };
  if (terminaEm && !/^\d{4}-\d{2}-\d{2}$/.test(terminaEm)) return { erro: 'Data de término inválida.' };
  if (maxOcorrencias != null && (!Number.isInteger(maxOcorrencias) || maxOcorrencias < 2 || maxOcorrencias > 1000)) {
    return { erro: 'O número de repetições vai de 2 a 1000.' };
  }
  if (terminaEm && maxOcorrencias) return { erro: 'Escolha terminar por data OU por número de vezes.' };

  // Dias da semana (só na diária). Todos marcados = sem restrição.
  let diasSemana = null;
  if (entrada.dias_semana != null && frequencia === 'DIARIA') {
    const lista = Array.isArray(entrada.dias_semana) ? [...new Set(entrada.dias_semana.map(Number))] : null;
    if (!lista || !lista.length || lista.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
      return { erro: 'Marque pelo menos um dia da semana para repetir.' };
    }
    diasSemana = lista.length === 7 ? null : lista.sort((a, b) => a - b);
  }

  const diaMes = paraData(base).getUTCDate();
  const proxima = proximaData(base, frequencia, diasSemana ? 1 : intervalo, diaMes, diasSemana);

  if (terminaEm && terminaEm < proxima) {
    return { erro: `Com essa frequência a próxima seria em ${proxima.split('-').reverse().join('/')}, depois do término escolhido.` };
  }

  return {
    dados: {
      frequencia,
      intervalo,
      modo,
      dia_semana: paraData(base).getUTCDay(),
      dia_mes: diaMes,
      dias_semana: diasSemana,
      proxima_ocorrencia: proxima,
      termina_em: terminaEm,
      max_ocorrencias: maxOcorrencias
    }
  };
}

// Grava a recorrência dentro da transação de criação da tarefa.
async function gravarRecorrencia(client, tarefaId, base, dados) {
  const { rows } = await client.query(
    `INSERT INTO help001.tarefa_recorrencias
       (tarefa_modelo_id, frequencia, intervalo, dia_semana, dia_mes,
        proxima_ocorrencia, termina_em, max_ocorrencias, ocorrencias_criadas, modo, dias_semana)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9, $10::smallint[])
     RETURNING id`,
    [tarefaId, dados.frequencia, dados.intervalo, dados.dia_semana, dados.dia_mes,
      dados.proxima_ocorrencia, dados.termina_em, dados.max_ocorrencias, dados.modo,
      dados.dias_semana ?? null]
  );

  await client.query(
    `UPDATE help001.tarefas SET recorrencia_id = $2, data_ocorrencia = $3 WHERE id = $1`,
    [tarefaId, rows[0].id, base]
  );

  return rows[0].id;
}

// ---------------------------------------------------------------------------
// Geração das ocorrências
// ---------------------------------------------------------------------------
// dataChave: identifica a ocorrência na série (uma por data).
// dataReferencia: base para a data inicial e o vencimento da nova tarefa.
// datas: { data_inicio, vencimento } já calculados (modo "ao concluir"); se
//        vier, tem prioridade sobre o cálculo a partir da referência.
async function criarOcorrencia(client, recorrencia, dataChave, dataReferencia = dataChave, datas = null) {
  // Copia da ocorrência mais recente da série (a que acabou de ser concluída,
  // no modo "ao concluir"), e não da primeira: assim as melhorias feitas no
  // título, na descrição, nos responsáveis e no checklist seguem adiante.
  // Canceladas não servem de base; sem nenhuma, usa a primeira (modelo).
  const base = (await client.query(
    `SELECT id FROM help001.tarefas
      WHERE recorrencia_id = $1 AND status <> 'CANCELADA' AND NOT eh_modelo
      ORDER BY data_ocorrencia DESC NULLS LAST, id DESC
      LIMIT 1`,
    [recorrencia.id]
  )).rows[0];
  const origemId = base?.id ?? recorrencia.tarefa_modelo_id;

  const modelo = (await client.query(
    `SELECT id, titulo, descricao_html, criador_id, empresa_origem_id, prioridade,
            to_char(data_inicio, 'YYYY-MM-DD') AS data_inicio,
            -- Distância entre a ocorrência e o vencimento, para repetir o prazo.
            vencimento - COALESCE(data_ocorrencia, data_inicio, criado_em::date) AS dias_prazo
       FROM help001.tarefas WHERE id = $1`,
    [origemId]
  )).rows[0];

  let vencimento = modelo.dias_prazo == null
    ? null
    : paraTexto(new Date(paraData(dataReferencia).getTime() + modelo.dias_prazo * 864e5));
  let dataInicio = modelo.data_inicio ? dataReferencia : null;
  if (datas) {
    vencimento = datas.vencimento;
    dataInicio = datas.data_inicio;
  }

  const nova = await client.query(
    `INSERT INTO help001.tarefas
       (titulo, descricao_html, criador_id, empresa_origem_id, prioridade,
        data_inicio, vencimento, recorrencia_id, data_ocorrencia)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (recorrencia_id, data_ocorrencia)
       WHERE recorrencia_id IS NOT NULL AND data_ocorrencia IS NOT NULL
     DO NOTHING
     RETURNING id`,
    [modelo.titulo, modelo.descricao_html, modelo.criador_id, modelo.empresa_origem_id,
      modelo.prioridade, dataInicio, vencimento,
      recorrencia.id, dataChave]
  );

  if (!nova.rows.length) return null; // já existe uma ocorrência nesta data
  const tarefaId = nova.rows[0].id;

  // Destinos e responsáveis da modelo. Quem saiu da empresa (inativo) ou
  // repassou a tarefa (ENCAMINHADA) não entra na nova ocorrência.
  const destinos = (await client.query(
    `SELECT td.id, td.setor_id, td.assunto_id, td.assunto_livre,
            COALESCE(array_agg(DISTINCT ta.usuario_id) FILTER (
              WHERE ta.status IN ('PENDENTE', 'EM_ANDAMENTO', 'CONCLUIDA') AND u.ativo
            ), '{}') AS usuarios
       FROM help001.tarefa_destinos td
       LEFT JOIN help001.tarefa_atribuicoes ta ON ta.destino_id = td.id
       LEFT JOIN help001.usuarios u ON u.id = ta.usuario_id
      WHERE td.tarefa_id = $1
      GROUP BY td.id
      ORDER BY td.id`,
    [modelo.id]
  )).rows;

  const responsaveis = [];

  for (const destino of destinos) {
    if (!destino.usuarios.length) continue;

    const novoDestino = await client.query(
      `INSERT INTO help001.tarefa_destinos (tarefa_id, setor_id, assunto_id, assunto_livre)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [tarefaId, destino.setor_id, destino.assunto_id, destino.assunto_livre]
    );

    for (const usuarioId of destino.usuarios) {
      await client.query(
        `INSERT INTO help001.tarefa_atribuicoes (destino_id, usuario_id) VALUES ($1, $2)`,
        [novoDestino.rows[0].id, usuarioId]
      );
      responsaveis.push(Number(usuarioId));
    }
  }

  if (!responsaveis.length) {
    throw new Error(`Recorrência ${recorrencia.id}: nenhum responsável ativo para a nova ocorrência.`);
  }

  // Checklist (desmarcado) com as mesmas checklists, ordem e pessoas
  // vinculadas a cada item. Lembretes têm data própria e não são copiados.
  const itens = (await client.query(
    `SELECT id, texto, ordem, grupo, criado_por FROM help001.tarefa_checklist
      WHERE tarefa_id = $1 ORDER BY ordem, id`,
    [modelo.id]
  )).rows;
  for (const item of itens) {
    const novoItem = (await client.query(
      `INSERT INTO help001.tarefa_checklist (tarefa_id, texto, ordem, grupo, criado_por)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [tarefaId, item.texto, item.ordem, item.grupo, item.criado_por]
    )).rows[0];
    await client.query(
      `INSERT INTO help001.tarefa_checklist_responsaveis (item_id, usuario_id)
       SELECT $1, cr.usuario_id
         FROM help001.tarefa_checklist_responsaveis cr
         JOIN help001.usuarios u ON u.id = cr.usuario_id AND u.ativo
        WHERE cr.item_id = $2
       ON CONFLICT DO NOTHING`,
      [novoItem.id, item.id]
    );
  }

  await client.query(
    `INSERT INTO help001.tarefa_historico (tarefa_id, autor_id, acao, detalhes)
     VALUES ($1, NULL, 'CRIADA', $2)`,
    [tarefaId, `Ocorrência automática da tarefa recorrente, copiada da #${modelo.id}.`]
  );

  return { tarefaId, titulo: modelo.titulo, prioridade: modelo.prioridade, responsaveis };
}

async function processar(recorrenciaId, hoje) {
  const client = await pool.connect();
  let criada = null;

  try {
    await client.query('BEGIN');

    const r = (await client.query(
      `SELECT id, tarefa_modelo_id, frequencia, intervalo, dia_mes, modo, dias_semana,
              to_char(proxima_ocorrencia, 'YYYY-MM-DD') AS proxima,
              to_char(termina_em, 'YYYY-MM-DD') AS termina_em,
              max_ocorrencias, ocorrencias_criadas
         FROM help001.tarefa_recorrencias
        WHERE id = $1 AND ativa
        FOR UPDATE SKIP LOCKED`,
      [recorrenciaId]
    )).rows[0];

    if (!r) { await client.query('ROLLBACK'); return null; }

    const esgotou = (r.max_ocorrencias && r.ocorrencias_criadas >= r.max_ocorrencias);
    let data = null;        // chave da nova ocorrência na série
    let referencia = null;  // base para início e vencimento
    let datas = null;       // datas já calculadas (modo "ao concluir")
    let proxima = r.proxima;

    if (!esgotou && r.modo === 'POR_DATA' && r.proxima <= hoje) {
      // Avança até a data devida mais recente (não cria as que ficaram para trás).
      data = r.proxima;
      while ((proxima = proximaData(data, r.frequencia, r.intervalo, r.dia_mes, r.dias_semana)) <= hoje) {
        data = proxima;
      }
      referencia = data;
    }

    if (!esgotou && r.modo === 'AO_CONCLUIR') {
      const ultima = (await client.query(
        `SELECT status, to_char(data_ocorrencia, 'YYYY-MM-DD') AS data,
                to_char(vencimento, 'YYYY-MM-DD') AS vencimento,
                to_char(data_inicio, 'YYYY-MM-DD') AS data_inicio
           FROM help001.tarefas
          WHERE recorrencia_id = $1
          ORDER BY data_ocorrencia DESC NULLS LAST, id DESC
          LIMIT 1`,
        [r.id]
      )).rows[0];
      if (ultima?.status === 'CONCLUIDA') {
        // A chave avança um dia depois da última, para não colidir quando a
        // anterior também é de hoje.
        const diaSeguinte = proximaData(ultima.data ?? hoje, 'DIARIA', 1);
        data = diaSeguinte > hoje ? diaSeguinte : hoje;

        if (ultima.vencimento) {
          // O vencimento anda pela frequência a partir do vencimento ANTERIOR
          // (venceu 10/11, mensal → 10/12). A próxima sempre vence DEPOIS do dia
          // em que a anterior foi finalizada: diária concluída em 17/11 vence
          // 18/11; se ela foi concluída com atraso, pula as datas que já passaram.
          // A data inicial anda junto, o mesmo número de vezes.
          const modelo = (await client.query(
            `SELECT to_char(vencimento, 'YYYY-MM-DD') AS vencimento,
                    to_char(data_inicio, 'YYYY-MM-DD') AS data_inicio
               FROM help001.tarefas WHERE id = $1`,
            [r.tarefa_modelo_id]
          )).rows[0];
          const diaVenc = paraData(modelo?.vencimento ?? ultima.vencimento).getUTCDate();
          const diaIni = paraData(modelo?.data_inicio ?? ultima.data_inicio ?? ultima.vencimento).getUTCDate();

          let vencimento = ultima.vencimento;
          let inicio = ultima.data_inicio;
          do {
            vencimento = proximaData(vencimento, r.frequencia, r.intervalo, diaVenc, r.dias_semana);
            if (inicio) inicio = proximaData(inicio, r.frequencia, r.intervalo, diaIni, r.dias_semana);
          } while (vencimento <= hoje);

          datas = { vencimento, data_inicio: inicio && inicio > vencimento ? vencimento : inicio };
          referencia = vencimento;
          proxima = vencimento;
        } else {
          // Sem vencimento: a nova começa no próximo dia da série depois de
          // hoje (diária concluída em 17/11 começa em 18/11).
          referencia = proximaData(hoje, r.frequencia, r.intervalo, r.dia_mes, r.dias_semana);
          datas = { vencimento: null, data_inicio: referencia };
          proxima = referencia;
        }
      }
    }

    const passouDoFim = referencia && r.termina_em && referencia > r.termina_em;

    if (data && !passouDoFim) {
      criada = await criarOcorrencia(client, r, data, referencia, datas);
    }

    const criadas = r.ocorrencias_criadas + (criada ? 1 : 0);
    const acabou = esgotou || passouDoFim ||
      (r.max_ocorrencias && criadas >= r.max_ocorrencias) ||
      (r.termina_em && r.modo === 'POR_DATA' && proxima > r.termina_em);

    await client.query(
      `UPDATE help001.tarefa_recorrencias
          SET ocorrencias_criadas = $2,
              -- Encerrada: a próxima data fica como estava (a tabela exige
              -- termina_em >= proxima_ocorrencia).
              proxima_ocorrencia = CASE WHEN $4 THEN GREATEST($3::date, proxima_ocorrencia)
                                        ELSE proxima_ocorrencia END,
              ativa = $4
        WHERE id = $1`,
      [r.id, criadas, proxima, !acabou]
    );

    await client.query('COMMIT');
  } catch (erro) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Erro na recorrência:', erro.message);
    return null;
  } finally {
    client.release();
  }

  if (criada) {
    avisar(
      criada.responsaveis,
      criada.prioridade === 'URGENTE' ? 'urgente-nova' : 'tarefa-nova',
      { tarefa_id: criada.tarefaId, titulo: criada.titulo, prioridade: criada.prioridade },
      {
        tipo: criada.prioridade === 'URGENTE' ? TIPO.URGENTE_NOVA : TIPO.TAREFA_NOVA,
        tarefa_id: criada.tarefaId,
        mensagem: `#${criada.tarefaId} — ${criada.titulo} (tarefa recorrente)`
      }
    );
  }
  return criada;
}

let rodando = false;

async function gerarPendentes() {
  if (rodando) return [];
  rodando = true;
  try {
    const hoje = (await pool.query(
      `SELECT to_char((now() AT TIME ZONE '${FUSO}')::date, 'YYYY-MM-DD') AS hoje`
    )).rows[0].hoje;

    const { rows } = await pool.query(
      `SELECT id FROM help001.tarefa_recorrencias
        WHERE ativa
          AND (modo = 'AO_CONCLUIR' OR proxima_ocorrencia <= $1::date)
        ORDER BY id`,
      [hoje]
    );

    const criadas = [];
    for (const { id } of rows) {
      const resultado = await processar(id, hoje);
      if (resultado) criadas.push(resultado);
    }
    return criadas;
  } catch (erro) {
    console.error('Erro ao gerar recorrências:', erro.message);
    return [];
  } finally {
    rodando = false;
  }
}

let temporizador = null;

function iniciar() {
  if (temporizador) return;
  temporizador = setInterval(gerarPendentes, INTERVALO_MS);
  temporizador.unref?.();
  gerarPendentes();
}

module.exports = {
  iniciar,
  gerarPendentes,
  proximaData,
  validarRecorrencia,
  gravarRecorrencia,
  FUSO
};
