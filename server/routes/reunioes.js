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
    res.json({ reuniao });
  } catch (erro) {
    next(erro);
  }
});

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
  const titulo = texto(req.body?.titulo, 180);
  const descricao = texto(req.body?.descricao, 5000);
  const link = texto(req.body?.link, 500);
  const responsavelId = idValido(req.body?.responsavel_id);
  const data = dataValida(req.body?.data);
  const horaInicio = horaValida(req.body?.hora_inicio);
  const horaFim = req.body?.hora_fim ? horaValida(req.body.hora_fim) : null;
  const participantes = Array.isArray(req.body?.participantes)
    ? [...new Set(req.body.participantes.map(Number))]
    : [];

  const erros = [];
  if (!titulo) erros.push('informe o motivo');
  if (!responsavelId) erros.push('escolha o responsável');
  if (!data || !horaInicio) erros.push('informe data e horário');
  if (req.body?.hora_fim && !horaFim) erros.push('horário de término inválido');
  if (horaFim && horaInicio && horaFim <= horaInicio) erros.push('o término precisa ser depois do início');
  if (link && !/^https?:\/\/\S+$/i.test(link)) erros.push('o link precisa começar com http:// ou https://');
  if (participantes.length > 100 || participantes.some((id) => !idValido(id))) {
    erros.push('lista de colaboradores inválida');
  }

  if (erros.length) {
    return res.status(400).json({ erro: `Confira: ${erros.join('; ')}.` });
  }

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
