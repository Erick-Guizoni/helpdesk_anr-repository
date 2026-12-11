// Manutenções programadas.
//
// GET  /api/manutencoes/ativa        (todos) em andamento e próxima, para a tela,
//                                     e a novidade ainda não vista (painel Novidades)
// POST /api/manutencoes/:id/novidade-vista (todos) marca o painel Novidades como visto
// GET  /api/manutencoes              (admin) lista / histórico de melhorias
// POST /api/manutencoes              (admin) agenda { titulo, descricao, data_inicio, hora_inicio, data_fim, hora_fim }
// PATCH /api/manutencoes/:id         (admin) edita: agendada muda tudo; em andamento muda o término e os textos
// POST /api/manutencoes/:id/cancelar (admin) cancela uma que ainda não começou
// POST /api/manutencoes/:id/encerrar (admin) conclui a manutenção (libera o sistema na hora)

const express = require('express');
const pool = require('../db');
const { carregarUsuario, PERFIL } = require('../middleware/auth');
const { avisar, TIPO } = require('../services/avisos');
const manutencao = require('../services/manutencao');

const router = express.Router();
router.use(carregarUsuario);

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_HORAS = 72;

function ehAdmin(usuario) {
  return usuario?.perfil_id === PERFIL.ADMINISTRADOR || usuario?.eh_admin === true;
}

function exigirAdmin(req, res, next) {
  if (ehAdmin(req.usuarioAtual)) return next();
  return res.status(403).json({ erro: 'Só administradores gerenciam manutenções.' });
}

function idValido(valor) {
  const id = Number(valor);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

router.get('/ativa', async (req, res, next) => {
  try {
    const [ativa, proxima] = await Promise.all([manutencao.buscarAtiva(), manutencao.buscarProxima()]);
    // Novidades: a última manutenção concluída nos últimos 30 dias, com
    // descrição, que este usuário ainda não viu.
    let novidade = null;
    if (!ativa) {
      const { rows } = await pool.query(
        `SELECT ${manutencao.CAMPOS} FROM help001.manutencoes m ${manutencao.JUNCOES}
          WHERE m.cancelada_em IS NULL
            AND COALESCE(m.encerrada_em, m.fim_em) <= now()
            AND COALESCE(m.encerrada_em, m.fim_em) > now() - interval '30 days'
            AND btrim(m.descricao) <> ''
            AND m.id > COALESCE((SELECT novidades_vista_id FROM help001.usuarios WHERE id = $1), 0)
          ORDER BY COALESCE(m.encerrada_em, m.fim_em) DESC, m.id DESC LIMIT 1`,
        [req.usuarioAtual.id]);
      novidade = rows[0] ?? null;
    }
    res.json({ ativa, proxima, novidade, sou_admin: ehAdmin(req.usuarioAtual) });
  } catch (erro) {
    next(erro);
  }
});

router.post('/:id/novidade-vista', async (req, res, next) => {
  try {
    const id = idValido(req.params.id);
    if (!id) return res.status(400).json({ erro: 'ID inválido.' });
    await pool.query(
      `UPDATE help001.usuarios
          SET novidades_vista_id = GREATEST(COALESCE(novidades_vista_id, 0), $2)
        WHERE id = $1`,
      [req.usuarioAtual.id, id]);
    res.json({ ok: true });
  } catch (erro) {
    next(erro);
  }
});

router.get('/', exigirAdmin, async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT ${manutencao.CAMPOS} FROM help001.manutencoes m ${manutencao.JUNCOES}
        ORDER BY m.inicio_em DESC LIMIT 300`);
    res.json({ manutencoes: rows });
  } catch (erro) {
    next(erro);
  }
});

router.post('/', exigirAdmin, async (req, res, next) => {
  const corpo = req.body ?? {};
  const titulo = typeof corpo.titulo === 'string' ? corpo.titulo.trim() : '';
  const descricao = typeof corpo.descricao === 'string' ? corpo.descricao.trim() : '';
  const { data_inicio: dataInicio, hora_inicio: horaInicio, data_fim: dataFim, hora_fim: horaFim } = corpo;

  if (!titulo || titulo.length > 150) return res.status(400).json({ erro: 'Informe o que será feito (até 150 caracteres).' });
  if (descricao.length > 5000) return res.status(400).json({ erro: 'Os detalhes podem ter até 5.000 caracteres.' });
  if (![dataInicio, dataFim].every((d) => DATA.test(d ?? '')) || ![horaInicio, horaFim].every((h) => HORA.test(h ?? ''))) {
    return res.status(400).json({ erro: 'Informe a data e a hora de início e de término.' });
  }

  try {
    const { rows: [periodo] } = await pool.query(
      `SELECT ($1::date + $2::time) AT TIME ZONE '${manutencao.FUSO}' AS inicio,
              ($3::date + $4::time) AT TIME ZONE '${manutencao.FUSO}' AS fim`,
      [dataInicio, horaInicio, dataFim, horaFim]);
    const inicio = new Date(periodo.inicio);
    const fim = new Date(periodo.fim);
    if (fim <= inicio) return res.status(400).json({ erro: 'O término precisa ser depois do início.' });
    if (fim <= new Date()) return res.status(400).json({ erro: 'Esse período já passou.' });
    if (fim - inicio > MAX_HORAS * 3600e3) return res.status(400).json({ erro: `A manutenção pode durar no máximo ${MAX_HORAS} horas.` });

    const { rows: conflito } = await pool.query(
      `SELECT id, titulo FROM help001.manutencoes
        WHERE cancelada_em IS NULL AND inicio_em < $2 AND $1 < COALESCE(encerrada_em, fim_em) LIMIT 1`,
      [inicio, fim]);
    if (conflito.length) {
      return res.status(409).json({ erro: `Já existe a manutenção #${conflito[0].id} (${conflito[0].titulo}) nesse período.` });
    }

    const { rows: [nova] } = await pool.query(
      `INSERT INTO help001.manutencoes (titulo, descricao, inicio_em, fim_em, criado_por)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [titulo, descricao, inicio, fim, req.usuarioAtual.id]);
    const { rows: [m] } = await pool.query(
      `SELECT ${manutencao.CAMPOS} FROM help001.manutencoes m ${manutencao.JUNCOES} WHERE m.id = $1`, [nova.id]);

    await avisar(await manutencao.usuariosAtivos(), 'manutencao-atualizada', {}, {
      tipo: TIPO.MANUTENCAO,
      mensagem: `Manutenção programada: o sistema ficará indisponível ${manutencao.periodo(m)}. Motivo: ${titulo}`,
    });
    await manutencao.atualizar();
    manutencao.avisarTelas();
    res.status(201).json({ manutencao: m, mensagem: 'Manutenção agendada. Todos os usuários foram avisados.' });
  } catch (erro) {
    next(erro);
  }
});

// PATCH /api/manutencoes/:id  { titulo, descricao, data_inicio, hora_inicio, data_fim, hora_fim }
// Agendada: muda tudo. Em andamento: o início fica como está (já começou);
// dá para mudar o término (estender ou encurtar) e os textos. Mudou o
// horário: todos os usuários são avisados de novo; o aviso de 15 minutos
// volta a valer para o horário novo.
router.patch('/:id', exigirAdmin, async (req, res, next) => {
  const id = idValido(req.params.id);
  if (!id) return res.status(400).json({ erro: 'Manutenção inválida.' });
  const corpo = req.body ?? {};
  const titulo = typeof corpo.titulo === 'string' ? corpo.titulo.trim() : '';
  const descricao = typeof corpo.descricao === 'string' ? corpo.descricao.trim() : '';
  const { data_inicio: dataInicio, hora_inicio: horaInicio, data_fim: dataFim, hora_fim: horaFim } = corpo;
  if (!titulo || titulo.length > 150) return res.status(400).json({ erro: 'Informe o que será feito (até 150 caracteres).' });
  if (descricao.length > 5000) return res.status(400).json({ erro: 'Os detalhes podem ter até 5.000 caracteres.' });
  if (!DATA.test(dataFim ?? '') || !HORA.test(horaFim ?? '')) return res.status(400).json({ erro: 'Informe a data e a hora de término.' });

  try {
    const { rows: [atual] } = await pool.query(
      `SELECT ${manutencao.CAMPOS} FROM help001.manutencoes m ${manutencao.JUNCOES} WHERE m.id = $1`, [id]);
    if (!atual) return res.status(404).json({ erro: 'Manutenção não encontrada.' });
    if (!['AGENDADA', 'EM_ANDAMENTO'].includes(atual.situacao)) {
      return res.status(409).json({ erro: 'Só dá para editar uma manutenção agendada ou em andamento.' });
    }
    const emAndamento = atual.situacao === 'EM_ANDAMENTO';
    if (!emAndamento && (!DATA.test(dataInicio ?? '') || !HORA.test(horaInicio ?? ''))) {
      return res.status(400).json({ erro: 'Informe a data e a hora de início.' });
    }

    const { rows: [periodo] } = await pool.query(
      `SELECT ($1::date + $2::time) AT TIME ZONE '${manutencao.FUSO}' AS inicio,
              ($3::date + $4::time) AT TIME ZONE '${manutencao.FUSO}' AS fim`,
      [emAndamento ? '2000-01-01' : dataInicio, emAndamento ? '00:00' : horaInicio, dataFim, horaFim]);
    const inicio = emAndamento ? new Date(atual.inicio_em) : new Date(periodo.inicio);
    const fim = new Date(periodo.fim);
    if (fim <= inicio) return res.status(400).json({ erro: 'O término precisa ser depois do início.' });
    if (fim <= new Date()) return res.status(400).json({ erro: emAndamento ? 'O término precisa ser depois de agora. Para terminar já, use "Concluir manutenção".' : 'Esse período já passou.' });
    if (!emAndamento && inicio <= new Date()) return res.status(400).json({ erro: 'O início precisa ser depois de agora.' });
    if (fim - inicio > MAX_HORAS * 3600e3) return res.status(400).json({ erro: `A manutenção pode durar no máximo ${MAX_HORAS} horas.` });

    const { rows: conflito } = await pool.query(
      `SELECT id, titulo FROM help001.manutencoes
        WHERE id <> $3 AND cancelada_em IS NULL AND inicio_em < $2 AND $1 < COALESCE(encerrada_em, fim_em) LIMIT 1`,
      [inicio, fim, id]);
    if (conflito.length) {
      return res.status(409).json({ erro: `Já existe a manutenção #${conflito[0].id} (${conflito[0].titulo}) nesse período.` });
    }

    await pool.query(
      'UPDATE help001.manutencoes SET titulo = $2, descricao = $3, inicio_em = $4, fim_em = $5 WHERE id = $1',
      [id, titulo, descricao, inicio, fim]);
    const { rows: [m] } = await pool.query(
      `SELECT ${manutencao.CAMPOS} FROM help001.manutencoes m ${manutencao.JUNCOES} WHERE m.id = $1`, [id]);

    const mudouHorario = new Date(atual.inicio_em).getTime() !== inicio.getTime()
      || new Date(atual.fim_em).getTime() !== fim.getTime();
    if (mudouHorario) {
      await avisar(await manutencao.usuariosAtivos(), 'manutencao-atualizada', {}, {
        tipo: TIPO.MANUTENCAO,
        mensagem: emAndamento
          ? `A manutenção em andamento agora vai até ${m.hora_fim}${m.data_fim !== m.data_inicio ? ` de ${m.data_fim}` : ''}.`
          : `Manutenção remarcada: o sistema ficará indisponível ${manutencao.periodo(m)}. ${titulo}`,
      });
    }
    await manutencao.atualizar();
    manutencao.avisarTelas();
    res.json({
      manutencao: m,
      mensagem: mudouHorario ? 'Manutenção alterada. Todos os usuários foram avisados do novo horário.' : 'Manutenção alterada.',
    });
  } catch (erro) {
    next(erro);
  }
});

async function mudar(req, res, next, tipo) {
  const id = idValido(req.params.id);
  if (!id) return res.status(400).json({ erro: 'Manutenção inválida.' });
  try {
    const { rows: [m] } = await pool.query(
      `SELECT ${manutencao.CAMPOS} FROM help001.manutencoes m ${manutencao.JUNCOES} WHERE m.id = $1`, [id]);
    if (!m) return res.status(404).json({ erro: 'Manutenção não encontrada.' });

    if (tipo === 'cancelar') {
      if (m.situacao !== 'AGENDADA') return res.status(409).json({ erro: 'Só dá para cancelar uma manutenção que ainda não começou. Se já começou, use "Encerrar agora".' });
      await pool.query('UPDATE help001.manutencoes SET cancelada_em = now(), cancelada_por = $2 WHERE id = $1', [id, req.usuarioAtual.id]);
      await avisar(await manutencao.usuariosAtivos(), 'manutencao-atualizada', {}, {
        tipo: TIPO.MANUTENCAO,
        mensagem: `A manutenção de ${manutencao.periodo(m)} foi cancelada. O sistema funciona normalmente.`,
      });
    } else {
      if (m.situacao !== 'EM_ANDAMENTO') return res.status(409).json({ erro: 'Esta manutenção não está em andamento.' });
      await pool.query('UPDATE help001.manutencoes SET encerrada_em = now(), encerrada_por = $2 WHERE id = $1', [id, req.usuarioAtual.id]);
      await avisar(await manutencao.usuariosAtivos(), 'manutencao-atualizada', {}, {
        tipo: TIPO.MANUTENCAO,
        mensagem: `Manutenção concluída: o sistema já está liberado. ${m.titulo}`,
      });
    }
    await manutencao.atualizar();
    manutencao.avisarTelas();
    res.json({ mensagem: tipo === 'cancelar' ? 'Manutenção cancelada.' : 'Manutenção concluída. O sistema foi liberado para todos.' });
  } catch (erro) {
    next(erro);
  }
}

router.post('/:id/cancelar', exigirAdmin, (req, res, next) => mudar(req, res, next, 'cancelar'));
router.post('/:id/encerrar', exigirAdmin, (req, res, next) => mudar(req, res, next, 'encerrar'));

module.exports = { router, ehAdmin };
