// /api/tarefas — Encaminhar e remover responsável.
// (Parte de server/routes/tarefas.js, dividido em módulos sem mudar o código.)
const pool = require("../../db");
const sse = require("../../services/sse");
const { avisar, TIPO } = require("../../services/avisos");
const { podeVerTarefa, podeEncaminhar } = require("../../middleware/permissao");
const recorrencia = require("../../services/recorrencia");
const {
  idValido,
  erroHttp,
  emTransacao,
  tratarErro,
  destinoDoSetor,
  envolvidos,
  podeRemoverPessoa,
} = require("./comum");

module.exports = function registrarRotas(router) {

  // POST /api/tarefas/:id/encaminhar
  // Corpo: { "atribuicao_id": 12, "usuario_id": 7, "motivo": "opcional" }
  // A atribuição atual vira ENCAMINHADA e o novo responsável recebe uma
  // atribuição PENDENTE no mesmo destino, com as mesmas regras da criação.
  router.post("/:id/encaminhar", async (req, res, next) => {
    const tarefaId = idValido(req.params.id);
    const atribuicaoId = idValido(req.body?.atribuicao_id);
    const novoUsuarioId = idValido(req.body?.usuario_id);
    const motivo = typeof req.body?.motivo === "string" ? req.body.motivo.trim() : "";
    const usuario = req.usuarioAtual;

    if (!tarefaId || !atribuicaoId || !novoUsuarioId || motivo.length > 500) {
      return res.status(400).json({ erro: "Escolha o novo responsável." });
    }

    try {
      const resultado = await emTransacao(async (client) => {
        const tarefaResult = await client.query(
          `SELECT id, status, criador_id, titulo, prioridade
             FROM help001.tarefas WHERE id = $1 FOR UPDATE`,
          [tarefaId],
        );
        const tarefa = tarefaResult.rows[0];
        if (!tarefa || !(await podeVerTarefa(client, tarefaId, usuario))) {
          throw erroHttp(404, "Tarefa não encontrada.");
        }
        if (tarefa.status === "CANCELADA") {
          throw erroHttp(409, "Esta tarefa foi cancelada.");
        }

        const atual = await client.query(
          `SELECT ta.id, ta.status, ta.usuario_id, u.nome,
                  td.id AS destino_id, td.setor_id, td.assunto_id
             FROM help001.tarefa_atribuicoes ta
             JOIN help001.tarefa_destinos td ON td.id = ta.destino_id
             JOIN help001.usuarios u ON u.id = ta.usuario_id
            WHERE td.tarefa_id = $1 AND ta.id = $2
            FOR UPDATE OF ta`,
          [tarefaId, atribuicaoId],
        );
        const atribuicao = atual.rows[0];
        if (!atribuicao) throw erroHttp(404, "Atribuição não encontrada.");
        if (!podeEncaminhar(usuario, atribuicao)) {
          throw erroHttp(403, "Você não pode encaminhar esta atribuição.");
        }
        if (atribuicao.usuario_id === novoUsuarioId) {
          throw erroHttp(400, "Escolha outra pessoa.");
        }

        const novoResult = await client.query(
          `SELECT u.id, u.nome, u.setor_id, u.perfil_id,
                  p.recebe_qualquer_assunto AS coringa,
                  (p.eh_gestor OR p.ve_todos_setores) AS gestor
             FROM help001.usuarios u
             JOIN help001.usuario_acesso p ON p.usuario_id = u.id
            WHERE u.id = $1 AND u.ativo = true
            FOR SHARE OF u`,
          [novoUsuarioId],
        );
        const novo = novoResult.rows[0];
        if (!novo) throw erroHttp(400, "O novo responsável precisa ser um usuário ativo.");
        // Sem assunto: pode encaminhar para qualquer colaborador ativo. Se for de
        // outro setor, a atribuição vai para o destino do setor dele.
        const destinoNovo = Number(novo.setor_id) === Number(atribuicao.setor_id) || novo.coringa
          ? atribuicao.destino_id
          : await destinoDoSetor(client, tarefaId, novo.setor_id);

        // A constraint atribuicao_unica permite uma linha por pessoa e destino.
        // Se a pessoa já recebeu e repassou antes, a linha antiga é reaberta.
        const existente = (await client.query(
          `SELECT id, status FROM help001.tarefa_atribuicoes
            WHERE destino_id = $1 AND usuario_id = $2
            FOR UPDATE`,
          [destinoNovo, novo.id],
        )).rows[0];

        if (existente && !["ENCAMINHADA", "CANCELADA"].includes(existente.status)) {
          throw erroHttp(409, `${novo.nome} já é responsável neste destino.`);
        }

        await client.query(
          `UPDATE help001.tarefa_atribuicoes SET status = 'ENCAMINHADA' WHERE id = $1`,
          [atribuicao.id],
        );

        let novaAtribuicaoId;
        if (existente) {
          await client.query(
            `UPDATE help001.tarefa_atribuicoes
                SET status = 'PENDENTE', atribuida_em = now(), aberta_em = NULL,
                    alerta_gestor_em = NULL, prazo_urgente_excedido_em = NULL,
                    planejado_para = NULL, concluida_em = NULL
              WHERE id = $1`,
            [existente.id],
          );
          novaAtribuicaoId = existente.id;
        } else {
          const inserida = await client.query(
            `INSERT INTO help001.tarefa_atribuicoes (destino_id, usuario_id)
             VALUES ($1, $2) RETURNING id`,
            [destinoNovo, novo.id],
          );
          novaAtribuicaoId = inserida.rows[0].id;
        }

        const detalhes =
          `Encaminhou de ${atribuicao.nome} para ${novo.nome}.` +
          (motivo ? ` Motivo: ${motivo}` : "");

        const evento = await client.query(
          `INSERT INTO help001.tarefa_historico
             (tarefa_id, autor_id, atribuicao_id, acao, detalhes)
           VALUES ($1, $2, $3, 'ENCAMINHADA', $4)
           RETURNING id, acao, detalhes, criado_em`,
          [tarefaId, usuario.id, novaAtribuicaoId, detalhes],
        );

        return { tarefa, atribuicao, novo, novaAtribuicaoId, evento: evento.rows[0] };
      });

      const { tarefa, atribuicao, novo } = resultado;

      avisar(
        [novo.id],
        tarefa.prioridade === "URGENTE" ? "urgente-nova" : "tarefa-nova",
        { tarefa_id: tarefaId, titulo: tarefa.titulo, prioridade: tarefa.prioridade, autor: usuario.nome },
        {
          tipo: tarefa.prioridade === "URGENTE" ? TIPO.URGENTE_NOVA : TIPO.TAREFA_NOVA,
          tarefa_id: tarefaId,
          mensagem: `#${tarefaId} — ${tarefa.titulo} (encaminhada por ${usuario.nome})`,
        },
      );
      sse.enviar(
        [tarefa.criador_id, atribuicao.usuario_id].filter((id) => id !== usuario.id),
        "tarefa-atualizada",
        { tarefa_id: tarefaId },
      );

      res.json({
        nova_atribuicao_id: resultado.novaAtribuicaoId,
        evento: resultado.evento,
      });
    } catch (erro) {
      tratarErro(erro, res, next);
    }
  });

  // POST /api/tarefas/:id/atribuicoes/:atribuicaoId/remover  { "motivo": "..." }
  // Tira a pessoa da tarefa (a atribuição fica CANCELADA, com histórico).
  // Não deixa a tarefa sem ninguém: para isso use Encaminhar ou cancele.
  router.post("/:id/atribuicoes/:atribuicaoId/remover", async (req, res, next) => {
    const tarefaId = idValido(req.params.id);
    const atribuicaoId = idValido(req.params.atribuicaoId);
    const usuario = req.usuarioAtual;
    const motivo = typeof req.body?.motivo === "string"
      ? req.body.motivo.replace(/\s+/g, " ").trim().slice(0, 500)
      : "";
    if (!tarefaId || !atribuicaoId) return res.status(400).json({ erro: "ID inválido." });

    try {
      const resultado = await emTransacao(async (client) => {
        const tarefa = (await client.query(
          `SELECT id, titulo, status, criador_id FROM help001.tarefas WHERE id = $1 FOR UPDATE`,
          [tarefaId],
        )).rows[0];
        if (!tarefa || !(await podeVerTarefa(client, tarefaId, usuario))) {
          throw erroHttp(404, "Tarefa não encontrada.");
        }

        const alvo = (await client.query(
          `SELECT ta.id, ta.usuario_id, ta.status, td.setor_id, u.nome
             FROM help001.tarefa_atribuicoes ta
             JOIN help001.tarefa_destinos td ON td.id = ta.destino_id
             JOIN help001.usuarios u ON u.id = ta.usuario_id
            WHERE ta.id = $1 AND td.tarefa_id = $2
            FOR UPDATE OF ta`,
          [atribuicaoId, tarefaId],
        )).rows[0];
        if (!alvo) throw erroHttp(404, "Responsável não encontrado nesta tarefa.");
        if (!["PENDENTE", "EM_ANDAMENTO"].includes(alvo.status)) {
          throw erroHttp(409, "Esta pessoa não está mais com a tarefa em aberto.");
        }
        if (!podeRemoverPessoa(usuario, tarefa, alvo)) {
          throw erroHttp(403, "Só quem criou a tarefa, o gestor do setor ou o administrador pode remover pessoas.");
        }

        const restantes = Number((await client.query(
          `SELECT COUNT(*) AS n
             FROM help001.tarefa_atribuicoes ta
             JOIN help001.tarefa_destinos td ON td.id = ta.destino_id
            WHERE td.tarefa_id = $1 AND ta.id <> $2
              AND ta.status IN ('PENDENTE', 'EM_ANDAMENTO', 'CONCLUIDA')`,
          [tarefaId, atribuicaoId],
        )).rows[0].n);
        if (restantes === 0) {
          throw erroHttp(409, `${alvo.nome} é a única pessoa na tarefa. Para trocar, use Encaminhar; para encerrar, cancele a tarefa.`);
        }

        await client.query(
          `UPDATE help001.tarefa_atribuicoes SET status = 'CANCELADA' WHERE id = $1`,
          [atribuicaoId],
        );

        // Se só sobraram partes concluídas, a tarefa fica concluída.
        const contagem = (await client.query(
          `SELECT COUNT(*) FILTER (WHERE ta.status IN ('PENDENTE', 'EM_ANDAMENTO')) AS abertas,
                  COUNT(*) FILTER (WHERE ta.status = 'CONCLUIDA') AS concluidas,
                  COUNT(*) FILTER (WHERE ta.status IN ('EM_ANDAMENTO', 'CONCLUIDA')) AS iniciadas
             FROM help001.tarefa_atribuicoes ta
             JOIN help001.tarefa_destinos td ON td.id = ta.destino_id
            WHERE td.tarefa_id = $1`,
          [tarefaId],
        )).rows[0];
        const statusTarefa = Number(contagem.abertas) === 0 && Number(contagem.concluidas) > 0
          ? "CONCLUIDA"
          : Number(contagem.iniciadas) > 0 ? "EM_ANDAMENTO" : "PENDENTE";
        await client.query(
          `UPDATE help001.tarefas
              SET status = $2::varchar(20),
                  concluido_em = CASE WHEN $2::varchar(20) = 'CONCLUIDA' THEN now() ELSE NULL END,
                  concluido_por = CASE WHEN $2::varchar(20) = 'CONCLUIDA' THEN $3::bigint ELSE NULL END
            WHERE id = $1`,
          [tarefaId, statusTarefa, usuario.id],
        );

        const evento = (await client.query(
          `INSERT INTO help001.tarefa_historico (tarefa_id, autor_id, atribuicao_id, acao, detalhes)
           VALUES ($1, $2, $3, 'RESPONSAVEL_REMOVIDO', $4)
           RETURNING id, acao, detalhes, criado_em`,
          [tarefaId, usuario.id, atribuicaoId,
            `Removeu ${alvo.nome} da tarefa.${motivo ? ` Motivo: ${motivo}` : ""}`.slice(0, 1000)],
        )).rows[0];

        return { tarefa, alvo, evento, statusTarefa };
      });

      const { tarefa, alvo, statusTarefa } = resultado;
      if (statusTarefa === "CONCLUIDA") setImmediate(() => recorrencia.gerarPendentes());

      if (Number(alvo.usuario_id) !== Number(usuario.id)) {
        avisar([Number(alvo.usuario_id)], "tarefa-removida",
          { tarefa_id: tarefaId, titulo: tarefa.titulo, autor: usuario.nome, motivo },
          {
            tipo: TIPO.TAREFA_REMOVIDA,
            // Sem link: quem saiu não abre mais a tarefa.
            tarefa_id: null,
            mensagem: `#${tarefaId} — ${tarefa.titulo}: você foi retirado por ${usuario.nome}.${motivo ? ` Motivo: ${motivo}` : ""}`.slice(0, 500),
          });
      }
      const outros = ((await envolvidos(pool, tarefaId))?.todos ?? []).map(Number)
        .filter((id) => id !== Number(usuario.id) && id !== Number(alvo.usuario_id));
      sse.enviar(outros, "tarefa-atualizada", { tarefa_id: tarefaId, status_tarefa: statusTarefa });

      res.json({ evento: resultado.evento, status_tarefa: statusTarefa });
    } catch (erro) {
      tratarErro(erro, res, next);
    }
  });
};
