const { PERFIL } = require('./auth');

// Quem pode ver uma tarefa:
//   - quem criou;
//   - quem tem ou já teve atribuição nela;
//   - o gestor do setor de algum destino da tarefa;
//   - perfil que enxerga todos os setores (ex.: GESTORES GERAL);
//   - o administrador.
// db pode ser o pool ou um client dentro de uma transação.
async function podeVerTarefa(db, tarefaId, usuario) {
  const { rows } = await db.query(
    `SELECT EXISTS (
       SELECT 1
         FROM help001.tarefas t
        WHERE t.id = $1
          AND (
            t.criador_id = $2
            -- Tarefa modelo (processo salvo) fica disponível para todos.
            OR t.eh_modelo
            OR $3::int = ${PERFIL.ADMINISTRADOR}
            OR $5::boolean
            OR EXISTS (
              SELECT 1
                FROM help001.tarefa_destinos td
                JOIN help001.tarefa_atribuicoes ta ON ta.destino_id = td.id
               WHERE td.tarefa_id = t.id AND ta.usuario_id = $2
                 -- Removido da tarefa (atribuição cancelada numa tarefa que
                 -- segue) deixa de ver. Quem encaminhou continua vendo.
                 AND (ta.status <> 'CANCELADA' OR t.status = 'CANCELADA')
            )
            OR ($3::int = ${PERFIL.GESTOR} AND EXISTS (
              SELECT 1
                FROM help001.tarefa_destinos td
               WHERE td.tarefa_id = t.id AND td.setor_id = $4
            ))
          )
     ) AS pode`,
    [tarefaId, usuario.id, usuario.perfil_id, usuario.setor_id, usuario.ve_todos_setores === true]
  );

  return rows[0].pode;
}

// Pode encaminhar uma atribuição em aberto: o próprio responsável,
// o gestor do setor daquele destino ou o administrador.
function podeEncaminhar(usuario, atribuicao) {
  if (!['PENDENTE', 'EM_ANDAMENTO'].includes(atribuicao.status)) return false;
  if (usuario.perfil_id === PERFIL.ADMINISTRADOR) return true;
  if (usuario.ve_todos_setores === true) return true;
  if (atribuicao.usuario_id === usuario.id) return true;
  return usuario.perfil_id === PERFIL.GESTOR &&
    atribuicao.setor_id === usuario.setor_id;
}

module.exports = { podeVerTarefa, podeEncaminhar };
