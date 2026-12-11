const express = require('express');
const pool = require('../db');
const { carregarUsuario } = require('../middleware/auth');
const urgencia = require('../services/urgencia');

const router = express.Router();

router.use(carregarUsuario);

// Atribuição "em aberto": ainda não concluída, cancelada ou encaminhada,
// numa tarefa que não foi cancelada.
const ABERTA = `ta.status IN ('PENDENTE', 'EM_ANDAMENTO')
                AND t.status <> 'CANCELADA'`;

// GET /api/painel/resumo
// Números da página inicial e dos contadores das abas.
router.get('/resumo', async (req, res, next) => {
  try {
    const usuarioId = req.usuarioAtual.id;

    const [contagens, reunioes, proximas, urgentes] = await Promise.all([
      pool.query(
        `SELECT
           COUNT(*) FILTER (WHERE ${ABERTA}) AS em_aberto,
           -- Atrasada = mesma regra do quadro: vencida e sem plano do
           -- responsável para hoje ou depois.
           COUNT(*) FILTER (WHERE ${ABERTA}
                              AND t.vencimento < current_date
                              AND (ta.planejado_para IS NULL
                                   OR ta.planejado_para < current_date)) AS atrasadas
         FROM help001.tarefa_atribuicoes ta
         JOIN help001.tarefa_destinos td ON td.id = ta.destino_id
         JOIN help001.tarefas t ON t.id = td.tarefa_id
         WHERE ta.usuario_id = $1 AND NOT t.eh_modelo`,
        [usuarioId]
      ),
      pool.query(
        `SELECT COUNT(*) AS hoje
           FROM help001.reunioes r
          WHERE r.status = 'AGENDADA'
            AND (r.inicio_em AT TIME ZONE $2)::date = (now() AT TIME ZONE $2)::date
            AND (
              r.responsavel_id = $1
              OR r.criado_por = $1
              OR EXISTS (
                SELECT 1 FROM help001.reuniao_participantes p
                 WHERE p.reuniao_id = r.id AND p.usuario_id = $1
              )
            )`,
        [usuarioId, process.env.FUSO_HORARIO || 'America/Sao_Paulo']
      ),
      // As 5 próximas: urgentes primeiro, depois por vencimento.
      pool.query(
        `SELECT t.id AS tarefa_id, t.titulo, t.prioridade, t.vencimento,
                ta.status AS status_atribuicao,
                to_char(ta.planejado_para, 'YYYY-MM-DD') AS planejado_para,
                criador.nome AS autor,
                COALESCE(td.assunto_livre, assunto.nome) AS assunto,
                setor.nome AS setor
           FROM help001.tarefa_atribuicoes ta
           JOIN help001.tarefa_destinos td ON td.id = ta.destino_id
           JOIN help001.tarefas t ON t.id = td.tarefa_id
           JOIN help001.usuarios criador ON criador.id = t.criador_id
           LEFT JOIN help001.assuntos assunto ON assunto.id = td.assunto_id
           JOIN help001.setores setor ON setor.id = td.setor_id
          WHERE ta.usuario_id = $1 AND ${ABERTA} AND NOT t.eh_modelo
          ORDER BY (t.prioridade = 'URGENTE') DESC,
                   t.vencimento ASC NULLS LAST,
                   t.criado_em ASC
          LIMIT 5`,
        [usuarioId]
      ),
      // Mesmo critério da aba Urgentes (gestor conta as do setor).
      urgencia.contarUrgentes(req.usuarioAtual)
    ]);

    res.json({
      em_aberto: contagens.rows[0].em_aberto,
      atrasadas: contagens.rows[0].atrasadas,
      urgentes,
      reunioes_hoje: reunioes.rows[0].hoje,
      proximas: proximas.rows
    });
  } catch (erro) {
    next(erro);
  }
});

module.exports = router;
