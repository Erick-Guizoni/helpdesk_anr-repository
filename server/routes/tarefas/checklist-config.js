// /api/tarefas — Checklist: ordem, pessoas, lembrete, texto e grupos.
// (Parte de server/routes/tarefas.js, dividido em módulos sem mudar o código.)
const pool = require("../../db");
const sse = require("../../services/sse");
const { avisar, TIPO } = require("../../services/avisos");
const { podeVerTarefa } = require("../../middleware/permissao");
const {
  idValido,
  erroHttp,
  emTransacao,
  tratarErro,
  envolvidos,
  exigirTarefaVisivel,
  ehEmitente,
  dataBr,
  textoLimpo,
  dataOuNulo,
  registrar,
  itemParaConfigurar,
} = require("./comum");

module.exports = function registrarRotas(router) {

  // PATCH /api/tarefas/:id/checklist-ordem  { "ids": [3, 1, 2, ...] }  (todos os itens)
  router.patch("/:id/checklist-ordem", async (req, res, next) => {
    const tarefaId = idValido(req.params.id);
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number) : null;
    if (!tarefaId || !ids || ids.some((id) => !idValido(id)) || new Set(ids).size !== ids.length) {
      return res.status(400).json({ erro: "Ordem inválida." });
    }
    try {
      await exigirTarefaVisivel(pool, tarefaId, req.usuarioAtual);
      await emTransacao(async (client) => {
        const status = (await client.query(
          `SELECT status FROM help001.tarefas WHERE id = $1 FOR UPDATE`, [tarefaId])).rows[0].status;
        if (status === "CANCELADA") throw erroHttp(409, "Esta tarefa foi cancelada.");
        const atuais = (await client.query(
          `SELECT id FROM help001.tarefa_checklist WHERE tarefa_id = $1`, [tarefaId])).rows.map((l) => Number(l.id));
        if (atuais.length !== ids.length || atuais.some((id) => !ids.includes(id))) {
          throw erroHttp(409, "O checklist mudou enquanto você reordenava. Abra a tarefa de novo.");
        }
        await client.query(
          `UPDATE help001.tarefa_checklist c SET ordem = x.ordem
             FROM unnest($2::bigint[]) WITH ORDINALITY AS x(id, ordem)
            WHERE c.id = x.id AND c.tarefa_id = $1`,
          [tarefaId, ids],
        );
      });
      res.json({ ok: true });
    } catch (erro) {
      tratarErro(erro, res, next);
    }
  });

  // PUT /api/tarefas/:id/checklist/:itemId/responsaveis  { "usuario_ids": [..] }
  // Vincula pessoas da tarefa ao item: só elas poderão marcá-lo como feito.
  router.put("/:id/checklist/:itemId/responsaveis", async (req, res, next) => {
    const tarefaId = idValido(req.params.id);
    const itemId = idValido(req.params.itemId);
    const usuario = req.usuarioAtual;
    const ids = Array.isArray(req.body?.usuario_ids) ? [...new Set(req.body.usuario_ids.map(Number))] : null;
    if (!tarefaId || !itemId || !ids || ids.length > 30 || ids.some((id) => !idValido(id))) {
      return res.status(400).json({ erro: "Escolha as pessoas corretamente." });
    }
    try {
      const resultado = await emTransacao(async (client) => {
        const { tarefa, item } = await itemParaConfigurar(client, tarefaId, itemId, usuario);
        if (!ehEmitente(tarefa, usuario) && Number(item.criado_por) !== Number(usuario.id)) {
          throw erroHttp(403, "Só quem criou a tarefa ou o item pode vincular pessoas.");
        }
        const pessoasDaTarefa = new Set([
          Number(tarefa.criador_id),
          ...(await client.query(
            `SELECT ta.usuario_id FROM help001.tarefa_atribuicoes ta
               JOIN help001.tarefa_destinos td ON td.id = ta.destino_id
              WHERE td.tarefa_id = $1 AND ta.status IN ('PENDENTE', 'EM_ANDAMENTO', 'CONCLUIDA')`,
            [tarefaId],
          )).rows.map((l) => Number(l.usuario_id)),
        ]);
        if (ids.some((id) => !pessoasDaTarefa.has(id))) {
          throw erroHttp(400, "Só dá para vincular pessoas que fazem parte da tarefa.");
        }
        await client.query(`DELETE FROM help001.tarefa_checklist_responsaveis WHERE item_id = $1`, [itemId]);
        if (ids.length) {
          await client.query(
            `INSERT INTO help001.tarefa_checklist_responsaveis (item_id, usuario_id)
             SELECT $1, unnest($2::bigint[])`,
            [itemId, ids],
          );
        }
        const nomes = ids.length ? (await client.query(
          `SELECT string_agg(nome, ', ' ORDER BY nome) AS n FROM help001.usuarios WHERE id = ANY($1::bigint[])`,
          [ids])).rows[0].n : "";
        const evento = await registrar(client, tarefaId, usuario.id, "CHECKLIST_VINCULADO",
          ids.length ? `Vinculou o item "${item.texto}" a ${nomes}.` : `Desvinculou as pessoas do item "${item.texto}".`);
        return { tarefa, item, evento };
      });
      const { tarefa, item } = resultado;
      const avisados = ids.filter((id) => id !== Number(usuario.id));
      if (avisados.length) {
        avisar(avisados, "tarefa-atualizada", { tarefa_id: tarefaId },
          {
            tipo: TIPO.CHECKLIST_VINCULADO,
            tarefa_id: tarefaId,
            mensagem: `#${tarefaId} — ${tarefa.titulo}: ${usuario.nome} deixou com você o item "${item.texto}".`.slice(0, 500),
          });
      }
      res.json({ evento: resultado.evento });
    } catch (erro) {
      tratarErro(erro, res, next);
    }
  });

  // PATCH /api/tarefas/:id/checklist/:itemId/lembrete  { "data": "..." | null, "texto": "..." }
  // Data de lembrete do item: no dia, a tarefa aparece em "Hoje" no quadro.
  router.patch("/:id/checklist/:itemId/lembrete", async (req, res, next) => {
    const tarefaId = idValido(req.params.id);
    const itemId = idValido(req.params.itemId);
    const usuario = req.usuarioAtual;
    const data = dataOuNulo(req.body?.data);
    const texto = textoLimpo(req.body?.texto, 500);
    if (!tarefaId || !itemId || data === undefined) return res.status(400).json({ erro: "Data inválida." });
    if (data && texto.length < 3) return res.status(400).json({ erro: "Descreva o lembrete." });
    try {
      const resultado = await emTransacao(async (client) => {
        const { item } = await itemParaConfigurar(client, tarefaId, itemId, usuario);
        await client.query(
          `UPDATE help001.tarefa_checklist SET lembrete_em = $2, lembrete_texto = $3 WHERE id = $1`,
          [itemId, data, data ? texto : null],
        );
        const evento = await registrar(client, tarefaId, usuario.id, "CHECKLIST_LEMBRETE",
          data ? `Colocou lembrete em ${dataBr(data)} no item "${item.texto}": ${texto}`
            : `Tirou o lembrete do item "${item.texto}".`);
        return { evento };
      });
      const outros = ((await envolvidos(pool, tarefaId))?.todos ?? []).map(Number)
        .filter((id) => id !== Number(usuario.id));
      sse.enviar(outros, "tarefa-atualizada", { tarefa_id: tarefaId });
      res.json(resultado);
    } catch (erro) {
      tratarErro(erro, res, next);
    }
  });

  // PATCH /api/tarefas/:id/checklist/:itemId/texto  { "texto": "..." }
  // Corrige o texto do item (erro de digitação). Quem criou a tarefa, quem
  // criou o item ou o administrador. Fica no histórico (de/para).
  router.patch("/:id/checklist/:itemId/texto", async (req, res, next) => {
    const tarefaId = idValido(req.params.id);
    const itemId = idValido(req.params.itemId);
    const usuario = req.usuarioAtual;
    const texto = textoLimpo(req.body?.texto, 300);
    if (!tarefaId || !itemId) return res.status(400).json({ erro: "ID inválido." });
    if (!texto || texto.length > 255) {
      return res.status(400).json({ erro: "O item precisa ter entre 1 e 255 caracteres." });
    }
    try {
      const resultado = await emTransacao(async (client) => {
        const { tarefa, item } = await itemParaConfigurar(client, tarefaId, itemId, usuario);
        if (!ehEmitente(tarefa, usuario) && Number(item.criado_por) !== Number(usuario.id)) {
          throw erroHttp(403, "Só quem criou a tarefa ou o item pode editar o texto.");
        }
        if (item.texto === texto) return { alterado: false };
        await client.query(`UPDATE help001.tarefa_checklist SET texto = $2 WHERE id = $1`, [itemId, texto]);
        const evento = await registrar(client, tarefaId, usuario.id, "CHECKLIST_EDITADO",
          `Corrigiu o item do checklist: "${item.texto}" → "${texto}".`);
        return { alterado: true, evento };
      });
      if (resultado.alterado) {
        const outros = ((await envolvidos(pool, tarefaId))?.todos ?? []).map(Number)
          .filter((id) => id !== Number(usuario.id));
        sse.enviar(outros, "tarefa-atualizada", { tarefa_id: tarefaId });
      }
      res.json(resultado);
    } catch (erro) {
      tratarErro(erro, res, next);
    }
  });

  // PATCH /api/tarefas/:id/checklist-grupo  { "de": "Nome atual" | null, "para": "Novo nome" }
  // Renomeia uma checklist (de = null ou "" é a primeira, a "Checklist" sem nome).
  // Pode: quem criou a tarefa, o admin, ou quem criou todos os itens dela.
  router.patch("/:id/checklist-grupo", async (req, res, next) => {
    const tarefaId = idValido(req.params.id);
    const usuario = req.usuarioAtual;
    const de = typeof req.body?.de === "string" ? req.body.de.trim() : "";
    const para = typeof req.body?.para === "string" ? req.body.para.replace(/\s+/g, " ").trim() : "";
    if (!tarefaId) return res.status(400).json({ erro: "Tarefa inválida." });
    if (!para || para.length > 80) {
      return res.status(400).json({ erro: "Informe o nome da checklist (até 80 caracteres)." });
    }
    try {
      const resultado = await emTransacao(async (client) => {
        const tarefa = (await client.query(
          `SELECT id, status, criador_id FROM help001.tarefas WHERE id = $1 FOR UPDATE`, [tarefaId])).rows[0];
        if (!tarefa || !(await podeVerTarefa(client, tarefaId, usuario))) {
          throw erroHttp(404, "Tarefa não encontrada.");
        }
        if (tarefa.status === "CANCELADA") throw erroHttp(409, "Esta tarefa foi cancelada.");

        const itens = (await client.query(
          `SELECT id, criado_por FROM help001.tarefa_checklist
            WHERE tarefa_id = $1 AND COALESCE(grupo, '') = $2
            FOR UPDATE`,
          [tarefaId, de],
        )).rows;
        if (!itens.length) throw erroHttp(404, "Checklist não encontrada.");
        const todosMeus = itens.every((item) => Number(item.criado_por) === Number(usuario.id));
        if (!ehEmitente(tarefa, usuario) && !todosMeus) {
          throw erroHttp(403, "Só quem criou a tarefa (ou todos os itens desta checklist) pode renomeá-la.");
        }
        if (para === (de || "Checklist") && de) return { alterado: false };

        const existe = (await client.query(
          `SELECT 1 FROM help001.tarefa_checklist
            WHERE tarefa_id = $1 AND grupo = $2 AND COALESCE(grupo, '') <> $3 LIMIT 1`,
          [tarefaId, para, de],
        )).rowCount;
        if (existe) throw erroHttp(409, `Já existe uma checklist chamada "${para}".`);

        await client.query(
          `UPDATE help001.tarefa_checklist SET grupo = $3
            WHERE tarefa_id = $1 AND COALESCE(grupo, '') = $2`,
          [tarefaId, de, para],
        );
        const evento = await registrar(client, tarefaId, usuario.id, "CHECKLIST_RENOMEADO",
          `Renomeou a checklist "${de || "Checklist"}" para "${para}".`);
        return { alterado: true, evento };
      });

      if (resultado.alterado) {
        const outros = ((await envolvidos(pool, tarefaId))?.todos ?? []).map(Number)
          .filter((id) => id !== Number(usuario.id));
        sse.enviar(outros, "tarefa-atualizada", { tarefa_id: tarefaId });
      }
      res.json(resultado);
    } catch (erro) {
      tratarErro(erro, res, next);
    }
  });
};
