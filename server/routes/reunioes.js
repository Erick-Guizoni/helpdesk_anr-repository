// Reuniões (telas 8, 9 e 10).
//
// Quem vê uma reunião: quem criou, o responsável e os participantes
// (o administrador vê todas). Quem pode concluir, cancelar e escrever a
// observação: o responsável, quem criou e o administrador.
//
// Data e hora chegam do formulário no horário local (America/Sao_Paulo,
// ou o FUSO_HORARIO do .env) e são gravadas como timestamptz.

const express = require('express');
const pool = require('../db');
const { carregarUsuario, PERFIL } = require('../middleware/auth');
const { avisar, TIPO } = require('../services/avisos');

const router = express.Router();
router.use(carregarUsuario);

// Vai direto no SQL, então só aceita nomes de fuso no formato Região/Cidade.
const FUSO = /^[A-Za-z]+(\/[A-Za-z_+-]+)+$/.test(process.env.FUSO_HORARIO || '')
  ? process.env.FUSO_HORARIO
  : 'America/Sao_Paulo';

function erroHttp(status, mensagem) {
  return Object.assign(new Error(mensagem), { httpStatus: status });
}

function idValido(valor) {
  const numero = Number(valor);
  return Number.isSafeInteger(numero) && numero > 0 ? numero : null;
}

function texto(valor, maximo) {
  return typeof valor === 'string' ? valor.trim().slice(0, maximo) : '';
}

function dataValida(valor) {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return null;
  const data = new Date(`${valor}T12:00:00Z`);
  return !Number.isNaN(data.getTime()) && data.toISOString().slice(0, 10) === valor
    ? valor : null;
}

function horaValida(valor) {
  return typeof valor === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(valor) ? valor : null;
}

// Campos devolvidos em lista e detalhe. Datas já no horário local, como texto.
const CAMPOS = `
  r.id, r.titulo, r.descricao, r.link, r.observacao, r.status,
  r.responsavel_id, responsavel.nome AS responsavel,
  r.criado_por, criador.nome AS criado_por_nome,
  to_char(r.inicio_em AT TIME ZONE '${FUSO}', 'YYYY-MM-DD') AS data,
  to_char(r.inicio_em AT TIME ZONE '${FUSO}', 'HH24:MI') AS hora_inicio,
  to_char(r.fim_em AT TIME ZONE '${FUSO}', 'HH24:MI') AS hora_fim,
  r.inicio_em, r.fim_em,
  (r.inicio_em AT TIME ZONE '${FUSO}')::date = (now() AT TIME ZONE '${FUSO}')::date AS hoje,
  COALESCE(r.fim_em, r.inicio_em + interval '1 hour') < now() AS passou,
  (SELECT COUNT(*) FROM help001.reuniao_participantes p WHERE p.reuniao_id = r.id) AS total_participantes`;

const JUNCOES = `
  JOIN help001.usuarios responsavel ON responsavel.id = r.responsavel_id
  JOIN help001.usuarios criador ON criador.id = r.criado_por`;

// $1 = id do usuário, $2 = perfil
const ENVOLVIDO = `(
     $2::int = ${PERFIL.ADMINISTRADOR}
  OR r.responsavel_id = $1
  OR r.criado_por = $1
  OR EXISTS (SELECT 1 FROM help001.reuniao_participantes p
              WHERE p.reuniao_id = r.id AND p.usuario_id = $1)
)`;

function podeGerenciar(usuario, reuniao) {
  return usuario.perfil_id === PERFIL.ADMINISTRADOR ||
    reuniao.responsavel_id === usuario.id ||
    reuniao.criado_por === usuario.id;
}

async function buscarReuniao(db, id, usuario) {
  const { rows } = await db.query(
    `SELECT ${CAMPOS} FROM help001.reunioes r ${JUNCOES}
      WHERE r.id = $3 AND ${ENVOLVIDO}`,
    [usuario.id, usuario.perfil_id, id]
  );
  if (!rows.length) return null;

  const participantes = await db.query(
    `SELECT u.id, u.nome, s.nome AS setor
       FROM help001.reuniao_participantes p
       JOIN help001.usuarios u ON u.id = p.usuario_id
       JOIN help001.setores s ON s.id = u.setor_id
      WHERE p.reuniao_id = $1
      ORDER BY u.nome`,
    [id]
  );

  const reuniao = rows[0];
  return {
    ...reuniao,
    participantes: participantes.rows,
    pode_gerenciar: podeGerenciar(usuario, reuniao)
  };
}

async function envolvidosIds(db, id) {
  const { rows } = await db.query(
    `SELECT responsavel_id AS id FROM help001.reunioes WHERE id = $1
     UNION SELECT criado_por FROM help001.reunioes WHERE id = $1
     UNION SELECT usuario_id FROM help001.reuniao_participantes WHERE reuniao_id = $1`,
    [id]
  );
  return rows.map((linha) => linha.id);
}

// GET /api/reunioes — agendadas (todas) e encerradas dos últimos 60 dias.
router.get('/', async (req, res, next) => {
  try {
    const u = req.usuarioAtual;
    const [agendadas, encerradas] = await Promise.all([
      pool.query(
        `SELECT ${CAMPOS} FROM help001.reunioes r ${JUNCOES}
          WHERE r.status = 'AGENDADA' AND ${ENVOLVIDO}
          ORDER BY r.inicio_em
          LIMIT 300`,
        [u.id, u.perfil_id]
      ),
      pool.query(
        `SELECT ${CAMPOS} FROM help001.reunioes r ${JUNCOES}
          WHERE r.status <> 'AGENDADA'
            AND r.inicio_em > now() - interval '60 days'
            AND ${ENVOLVIDO}
          ORDER BY r.inicio_em DESC
          LIMIT 100`,
        [u.id, u.perfil_id]
      )
    ]);

    res.json({ agendadas: agendadas.rows, encerradas: encerradas.rows });
  } catch (erro) {
    next(erro);
  }
});

// GET /api/reunioes/pessoas — usuários ativos para responsável e colaboradores.
router.get('/pessoas', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT u.id, u.nome, s.nome AS setor
         FROM help001.usuarios u
         JOIN help001.setores s ON s.id = u.setor_id
        WHERE u.ativo = true
        ORDER BY u.nome`
    );
    res.json({ pessoas: rows });
  } catch (erro) {
    next(erro);
  }
});

// GET /api/reunioes/:id
router.get('/:id', async (req, res, next) => {
  const id = idValido(req.params.id);
  if (!id) return res.status(400).json({ erro: 'ID inválido.' });

  try {
    const reuniao = await buscarReuniao(pool, id, req.usuarioAtual);
    if (!reuniao) return res.status(404).json({ erro: 'Reunião não encontrada.' });
    const { rows: alteracoes } = await pool.query(
      `SELECT a.id, a.detalhes, a.criado_em, u.nome AS autor
         FROM help001.reuniao_alteracoes a
         JOIN help001.usuarios u ON u.id = a.autor_id
        WHERE a.reuniao_id = $1
        ORDER BY a.criado_em DESC, a.id DESC`,
      [id]
    );
    res.json({ reuniao: { ...reuniao, alteracoes } });
  } catch (erro) {
    next(erro);
  }
});

// Lê e valida o formulário de agendar/editar. Devolve { dados } ou { erro }.
function lerFormulario(body) {
  const dados = {
    titulo: texto(body?.titulo, 180),
    descricao: texto(body?.descricao, 5000),
    link: texto(body?.link, 500),
    responsavelId: idValido(body?.responsavel_id),
    data: dataValida(body?.data),
    horaInicio: horaValida(body?.hora_inicio),
    horaFim: body?.hora_fim ? horaValida(body.hora_fim) : null,
    participantes: Array.isArray(body?.participantes)
      ? [...new Set(body.participantes.map(Number))]
      : []
  };

  const erros = [];
  if (!dados.titulo) erros.push('informe o motivo');
  if (!dados.responsavelId) erros.push('escolha o responsável');
  if (!dados.data || !dados.horaInicio) erros.push('informe data e horário');
  if (body?.hora_fim && !dados.horaFim) erros.push('horário de término inválido');
  if (dados.horaFim && dados.horaInicio && dados.horaFim <= dados.horaInicio) {
    erros.push('o término precisa ser depois do início');
  }
  if (dados.link && !/^https?:\/\/\S+$/i.test(dados.link)) {
    erros.push('o link precisa começar com http:// ou https://');
  }
  if (dados.participantes.length > 100 || dados.participantes.some((id) => !idValido(id))) {
    erros.push('lista de colaboradores inválida');
  }
  return erros.length ? { erro: `Confira: ${erros.join('; ')}.` } : { dados };
}

/*
  POST /api/reunioes
  {
    "titulo": "Reunião de organização gerentes",
    "descricao": "Pauta...",
    "responsavel_id": 2,
    "participantes": [3, 4],
    "data": "2026-11-10",
    "hora_inicio": "17:30",
    "hora_fim": "18:30",          (opcional)
    "link": "https://meet..."     (opcional)
  }
*/
router.post('/', async (req, res, next) => {
  const u = req.usuarioAtual;
  const { dados, erro } = lerFormulario(req.body);
  if (erro) return res.status(400).json({ erro });
  const { titulo, descricao, link, responsavelId, data, horaInicio, horaFim, participantes } = dados;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const pessoas = [...new Set([responsavelId, ...participantes])];
    const ativos = await client.query(
      `SELECT id FROM help001.usuarios WHERE id = ANY($1::bigint[]) AND ativo = true`,
      [pessoas]
    );
    if (ativos.rows.length !== pessoas.length) {
      throw erroHttp(400, 'Responsável e colaboradores precisam ser usuários ativos.');
    }

    const { rows } = await client.query(
      `INSERT INTO help001.reunioes
         (titulo, descricao, responsavel_id, criado_por, inicio_em, fim_em, link)
       VALUES (
         $1, $2, $3, $4,
         ($5::date + $6::time) AT TIME ZONE '${FUSO}',
         CASE WHEN $7::time IS NULL THEN NULL
              ELSE ($5::date + $7::time) AT TIME ZONE '${FUSO}' END,
         NULLIF($8, '')
       )
       RETURNING id, inicio_em < now() - interval '5 minutes' AS no_passado`,
      [titulo, descricao, responsavelId, u.id, data, horaInicio, horaFim, link]
    );

    if (rows[0].no_passado) {
      throw erroHttp(400, 'A reunião precisa ser agendada para agora ou para o futuro.');
    }

    const reuniaoId = rows[0].id;

    // O responsável não precisa estar na lista de participantes.
    const colaboradores = participantes.filter((id) => id !== responsavelId);
    if (colaboradores.length) {
      await client.query(
        `INSERT INTO help001.reuniao_participantes (reuniao_id, usuario_id, adicionado_por)
         SELECT $1, unnest($2::bigint[]), $3`,
        [reuniaoId, colaboradores, u.id]
      );
    }

    await client.query('COMMIT');

    const reuniao = await buscarReuniao(pool, reuniaoId, u);
    avisar(
      [responsavelId, ...colaboradores].filter((id) => id !== u.id),
      'reuniao-nova',
      { reuniao_id: reuniaoId, titulo, data, hora_inicio: horaInicio },
      {
        tipo: TIPO.REUNIAO_NOVA,
        mensagem: `${titulo} · ${data.split('-').reverse().join('/')} às ${horaInicio} (agendada por ${u.nome})`
      }
    );

    res.status(201).json({ reuniao });
  } catch (erro) {
    await client.query('ROLLBACK').catch(() => {});
    if (erro.httpStatus) return res.status(erro.httpStatus).json({ erro: erro.message });
    next(erro);
  } finally {
    client.release();
  }
});

// Data "2026-11-10" -> "10/11/2026".
function dataBr(data) {
  return data.split('-').reverse().join('/');
}

function quando(d) {
  return `${dataBr(d.data)} ${d.hora_inicio ?? d.horaInicio}${(d.hora_fim ?? d.horaFim) ? `–${d.hora_fim ?? d.horaFim}` : ''}`;
}

/*
  PUT /api/reunioes/:id  — editar uma reunião agendada (mesmo corpo do POST).
  Quem pode: o responsável, quem agendou e o administrador. Cada alteração
  fica salva em reuniao_alteracoes e os participantes são avisados:
  quem continua recebe "reunião alterada", quem entrou recebe "nova reunião"
  e quem saiu recebe "você foi retirado".
*/
router.put('/:id', async (req, res, next) => {
  const id = idValido(req.params.id);
  const u = req.usuarioAtual;
  if (!id) return res.status(400).json({ erro: 'ID inválido.' });

  const { dados, erro } = lerFormulario(req.body);
  if (erro) return res.status(400).json({ erro });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const atual = await buscarReuniao(client, id, u);
    if (!atual) throw erroHttp(404, 'Reunião não encontrada.');
    if (!atual.pode_gerenciar) {
      throw erroHttp(403, 'Só o responsável ou quem agendou pode alterar esta reunião.');
    }
    if (atual.status !== 'AGENDADA') throw erroHttp(409, 'Esta reunião já foi encerrada.');
    await client.query('SELECT 1 FROM help001.reunioes WHERE id = $1 FOR UPDATE', [id]);
    // Duas pessoas editando ao mesmo tempo: quem salvar por último não apaga
    // a alteração do outro sem ver.
    if (req.body?.versao !== undefined) {
      const { rows: [v] } = await client.query(
        'SELECT COALESCE(max(id), 0) AS ultima FROM help001.reuniao_alteracoes WHERE reuniao_id = $1', [id]);
      if (Number(v.ultima) !== Number(req.body.versao)) {
        throw erroHttp(409, 'Outra pessoa alterou esta reunião enquanto você editava. Feche e abra de novo para ver a versão atual.');
      }
    }

    const pessoas = [...new Set([dados.responsavelId, ...dados.participantes])];
    const ativos = await client.query(
      `SELECT id, nome FROM help001.usuarios WHERE id = ANY($1::bigint[]) AND ativo = true`,
      [pessoas]
    );
    // Quem já estava na reunião pode continuar mesmo que tenha sido inativado.
    const jaEstavam = new Set([Number(atual.responsavel_id), ...atual.participantes.map((p) => Number(p.id))]);
    const ativosIds = new Set(ativos.rows.map((l) => Number(l.id)));
    if (pessoas.some((pid) => !ativosIds.has(pid) && !jaEstavam.has(pid))) {
      throw erroHttp(400, 'Responsável e colaboradores precisam ser usuários ativos.');
    }

    const colaboradores = dados.participantes.filter((pid) => pid !== dados.responsavelId);
    const antes = new Set(atual.participantes.map((p) => Number(p.id)));
    const depois = new Set(colaboradores);
    const entraram = colaboradores.filter((pid) => !antes.has(pid));
    const sairam = [...antes].filter((pid) => !depois.has(pid));

    const nomes = new Map((await client.query(
      `SELECT id, nome FROM help001.usuarios WHERE id = ANY($1::bigint[])`,
      [[...pessoas, ...sairam, Number(atual.responsavel_id)]]
    )).rows.map((l) => [Number(l.id), l.nome]));
    const listaNomes = (ids) => ids.map((pid) => nomes.get(pid) ?? `#${pid}`).join(', ');

    const mudancas = [];
    if (dados.titulo !== atual.titulo) mudancas.push(`Nome: "${atual.titulo}" → "${dados.titulo}"`);
    const mudouHorario = dados.data !== atual.data || dados.horaInicio !== atual.hora_inicio ||
      (dados.horaFim ?? null) !== (atual.hora_fim ?? null);
    if (mudouHorario) mudancas.push(`Data/horário: ${quando(atual)} → ${quando(dados)}`);
    if ((dados.link || '') !== (atual.link || '')) {
      mudancas.push(dados.link ? (atual.link ? 'Link alterado' : 'Link incluído') : 'Link removido');
    }
    if (dados.descricao !== (atual.descricao ?? '')) mudancas.push('Descrição alterada');
    if (dados.responsavelId !== Number(atual.responsavel_id)) {
      mudancas.push(`Responsável: ${nomes.get(Number(atual.responsavel_id))} → ${nomes.get(dados.responsavelId)}`);
    }
    if (entraram.length) mudancas.push(`Entraram: ${listaNomes(entraram)}`);
    if (sairam.length) mudancas.push(`Saíram: ${listaNomes(sairam)}`);

    if (!mudancas.length) {
      await client.query('ROLLBACK');
      return res.json({ reuniao: atual, alterado: false });
    }

    const { rows } = await client.query(
      `UPDATE help001.reunioes
          SET titulo = $2, descricao = $3, responsavel_id = $4,
              inicio_em = ($5::date + $6::time) AT TIME ZONE '${FUSO}',
              fim_em = CASE WHEN $7::time IS NULL THEN NULL
                            ELSE ($5::date + $7::time) AT TIME ZONE '${FUSO}' END,
              link = NULLIF($8, '')
        WHERE id = $1
        RETURNING inicio_em < now() - interval '5 minutes' AS no_passado`,
      [id, dados.titulo, dados.descricao, dados.responsavelId,
        dados.data, dados.horaInicio, dados.horaFim, dados.link]
    );
    if (mudouHorario && rows[0].no_passado) {
      throw erroHttp(400, 'A nova data e horário precisam ser agora ou no futuro.');
    }

    if (sairam.length) {
      await client.query(
        `DELETE FROM help001.reuniao_participantes
          WHERE reuniao_id = $1 AND usuario_id = ANY($2::bigint[])`,
        [id, sairam]
      );
    }
    if (entraram.length) {
      await client.query(
        `INSERT INTO help001.reuniao_participantes (reuniao_id, usuario_id, adicionado_por)
         SELECT $1, unnest($2::bigint[]), $3
         ON CONFLICT DO NOTHING`,
        [id, entraram, u.id]
      );
    }

    const detalhes = mudancas.join('\n');
    await client.query(
      `INSERT INTO help001.reuniao_alteracoes (reuniao_id, autor_id, detalhes)
       VALUES ($1, $2, $3)`,
      [id, u.id, detalhes.slice(0, 4000)]
    );

    await client.query('COMMIT');

    // Avisos (depois do COMMIT).
    const eu = Number(u.id);
    const responsavelAntigo = Number(atual.responsavel_id);
    const novosNaReuniao = [...entraram];
    if (dados.responsavelId !== responsavelAntigo && !antes.has(dados.responsavelId)) {
      novosNaReuniao.push(dados.responsavelId);
    }
    const retirados = sairam.filter((pid) => pid !== dados.responsavelId);
    if (dados.responsavelId !== responsavelAntigo && !depois.has(responsavelAntigo) &&
        responsavelAntigo !== Number(atual.criado_por)) {
      retirados.push(responsavelAntigo);
    }
    const continuam = (await envolvidosIds(pool, id)).map(Number)
      .filter((pid) => !novosNaReuniao.includes(pid));

    const resumo = mudancas.join(' · ');
    avisar(
      continuam.filter((pid) => pid !== eu),
      'reuniao-alterada',
      { reuniao_id: id, titulo: dados.titulo, resumo, autor: u.nome },
      {
        tipo: TIPO.REUNIAO_ALTERADA,
        mensagem: `${dados.titulo} — alterada por ${u.nome}: ${resumo}`.slice(0, 500)
      }
    );
    avisar(
      novosNaReuniao.filter((pid) => pid !== eu),
      'reuniao-nova',
      { reuniao_id: id, titulo: dados.titulo, data: dados.data, hora_inicio: dados.horaInicio },
      {
        tipo: TIPO.REUNIAO_NOVA,
        mensagem: `${dados.titulo} · ${dataBr(dados.data)} às ${dados.horaInicio} (incluído por ${u.nome})`
      }
    );
    avisar(
      retirados.filter((pid) => pid !== eu),
      'reuniao-atualizada',
      { reuniao_id: id, titulo: dados.titulo, status: 'RETIRADO' },
      {
        tipo: TIPO.REUNIAO_ALTERADA,
        mensagem: `Você foi retirado da reunião "${atual.titulo}" por ${u.nome}.`
      }
    );

    const reuniao = await buscarReuniao(pool, id, u);
    res.json({ reuniao, alterado: true, mudancas });
  } catch (erro) {
    await client.query('ROLLBACK').catch(() => {});
    if (erro.httpStatus) return res.status(erro.httpStatus).json({ erro: erro.message });
    next(erro);
  } finally {
    client.release();
  }
});

// PATCH /api/reunioes/:id  { "observacao": "...", "status": "CONCLUIDA" | "CANCELADA" }
// Os dois campos são opcionais; envie só o que mudou.
router.patch('/:id', async (req, res, next) => {
  const id = idValido(req.params.id);
  const u = req.usuarioAtual;
  const temObservacao = typeof req.body?.observacao === 'string';
  const observacao = temObservacao ? req.body.observacao.trim().slice(0, 5000) : null;
  const status = req.body?.status;

  if (!id || (!temObservacao && !status) ||
      (status && !['CONCLUIDA', 'CANCELADA'].includes(status))) {
    return res.status(400).json({ erro: 'Nada para alterar.' });
  }

  try {
    const atual = await buscarReuniao(pool, id, u);
    if (!atual) return res.status(404).json({ erro: 'Reunião não encontrada.' });
    if (!atual.pode_gerenciar) {
      return res.status(403).json({ erro: 'Só o responsável ou quem agendou pode alterar esta reunião.' });
    }
    if (status && atual.status !== 'AGENDADA') {
      return res.status(409).json({ erro: 'Esta reunião já foi encerrada.' });
    }

    await pool.query(
      `UPDATE help001.reunioes
          SET observacao = COALESCE($2, observacao),
              status = COALESCE($3, status)
        WHERE id = $1`,
      [id, observacao, status ?? null]
    );

    const reuniao = await buscarReuniao(pool, id, u);

    if (status) {
      avisar(
        (await envolvidosIds(pool, id)).filter((pessoa) => pessoa !== u.id),
        'reuniao-atualizada',
        { reuniao_id: id, titulo: reuniao.titulo, status },
        status === 'CANCELADA'
          ? { tipo: TIPO.REUNIAO_CANCELADA, mensagem: `Reunião cancelada: ${reuniao.titulo}` }
          : null
      );
    }

    res.json({ reuniao });
  } catch (erro) {
    next(erro);
  }
});

module.exports = router;
