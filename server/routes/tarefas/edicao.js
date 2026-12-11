// /api/tarefas — Título, descrição, atribuir pessoas e recorrência.
// (Parte de server/routes/tarefas.js, dividido em módulos sem mudar o código.)
const pool = require("../../db");
const { PERFIL } = require("../../middleware/auth");
const sse = require("../../services/sse");
const { avisar, TIPO } = require("../../services/avisos");
const { podeVerTarefa } = require("../../middleware/permissao");
const recorrencia = require("../../services/recorrencia");
const {
  idValido,
  validarDestino,
  erroHttp,
  emTransacao,
  tratarErro,
  destinoDoSetor,
  agruparPorSetor,
  envolvidos,
  exigirTarefaVisivel,
  podeAtribuir,
  dataBr,
  registrar,
} = require("./comum");

module.exports = function registrarRotas(router) {

  // PATCH /api/tarefas/:id/titulo  { "titulo": "..." }
  // Corrige o título (ex.: erro de digitação). Só quem criou ou o administrador.
  router.patch("/:id/titulo", async (req, res, next) => {
    const tarefaId = idValido(req.params.id);
    const titulo = typeof req.body?.titulo === "string"
      ? req.body.titulo.replace(/\s+/g, " ").trim()
      : "";
    const usuario = req.usuarioAtual;

    if (!tarefaId) return res.status(400).json({ erro: "ID inválido." });
    if (!titulo || titulo.length > 180) {
      return res.status(400).json({ erro: "Informe um título de até 180 caracteres." });
    }

    try {
      const resultado = await emTransacao(async (client) => {
        const tarefa = (await client.query(
          `SELECT id, titulo, status, criador_id FROM help001.tarefas WHERE id = $1 FOR UPDATE`,
          [tarefaId],
        )).rows[0];
        if (!tarefa || !(await podeVerTarefa(client, tarefaId, usuario))) {
          throw erroHttp(404, "Tarefa não encontrada.");
        }
        if (Number(tarefa.criador_id) !== Number(usuario.id) &&
            usuario.perfil_id !== PERFIL.ADMINISTRADOR) {
          throw erroHttp(403, "Só quem criou a tarefa pode alterar o título.");
        }
        if (tarefa.status === "CANCELADA") throw erroHttp(409, "Esta tarefa foi cancelada.");
        if (tarefa.titulo === titulo) return { alterado: false, titulo };
        const base = req.body?.titulo_anterior;
        if (typeof base === "string" && base !== tarefa.titulo) {
          throw erroHttp(409, `Outra pessoa já mudou o título para "${tarefa.titulo}". Feche e abra a tarefa de novo.`);
        }

        await client.query(`UPDATE help001.tarefas SET titulo = $2 WHERE id = $1`, [tarefaId, titulo]);
        const evento = (await client.query(
          `INSERT INTO help001.tarefa_historico (tarefa_id, autor_id, acao, detalhes)
           VALUES ($1, $2, 'TITULO_ALTERADO', $3)
           RETURNING id, acao, detalhes, criado_em`,
          [tarefaId, usuario.id, `Alterou o título de "${tarefa.titulo}" para "${titulo}".`.slice(0, 1000)],
        )).rows[0];
        return { alterado: true, titulo, evento };
      });

      if (resultado.alterado) {
        const ids = ((await envolvidos(pool, tarefaId))?.todos ?? []).map(Number).filter((id) => id !== usuario.id);
        sse.enviar(ids, "tarefa-atualizada", { tarefa_id: tarefaId });
      }
      res.json(resultado);
    } catch (erro) {
      tratarErro(erro, res, next);
    }
  });

  // PATCH /api/tarefas/:id/descricao  { "descricao": "texto simples" }
  // Corrige ou completa a descrição depois de criada. Só quem criou (ou o
  // administrador). Os responsáveis em aberto são avisados da mudança.
  router.patch("/:id/descricao", async (req, res, next) => {
    const tarefaId = idValido(req.params.id);
    const usuario = req.usuarioAtual;
    const descricao = typeof req.body?.descricao === "string" ? req.body.descricao.trim() : null;

    if (!tarefaId) return res.status(400).json({ erro: "ID inválido." });
    if (descricao === null || descricao.length > 20000) {
      return res.status(400).json({ erro: "Descrição inválida (até 20.000 caracteres)." });
    }

    try {
      const resultado = await emTransacao(async (client) => {
        const tarefa = (await client.query(
          `SELECT id, titulo, status, criador_id, descricao_html
             FROM help001.tarefas WHERE id = $1 FOR UPDATE`,
          [tarefaId],
        )).rows[0];
        if (!tarefa || !(await podeVerTarefa(client, tarefaId, usuario))) {
          throw erroHttp(404, "Tarefa não encontrada.");
        }
        if (Number(tarefa.criador_id) !== Number(usuario.id) &&
            usuario.perfil_id !== PERFIL.ADMINISTRADOR) {
          throw erroHttp(403, "Só quem criou a tarefa pode alterar a descrição.");
        }
        if (tarefa.status === "CANCELADA") throw erroHttp(409, "Esta tarefa foi cancelada.");

        const descricaoSegura = descricao
          .replaceAll("&", "&amp;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;")
          .replaceAll('"', "&quot;")
          .replaceAll("'", "&#39;")
          .replaceAll("\n", "<br>");
        if (descricaoSegura === (tarefa.descricao_html ?? "")) return { alterado: false, tarefa };
        // Duas pessoas editando ao mesmo tempo: a segunda não apaga a primeira.
        const base = req.body?.descricao_anterior_html;
        if (typeof base === "string" && base !== (tarefa.descricao_html ?? "")) {
          throw erroHttp(409, "Outra pessoa alterou a descrição enquanto você editava. Copie o seu texto, feche e abra a tarefa de novo para ver a versão atual.");
        }

        await client.query(
          `UPDATE help001.tarefas SET descricao_html = $2 WHERE id = $1`,
          [tarefaId, descricaoSegura],
        );
        const evento = (await client.query(
          `INSERT INTO help001.tarefa_historico (tarefa_id, autor_id, acao, detalhes)
           VALUES ($1, $2, 'DESCRICAO_ALTERADA', $3)
           RETURNING id, acao, detalhes, criado_em`,
          [tarefaId, usuario.id, descricao ? "Alterou a descrição." : "Apagou a descrição."],
        )).rows[0];

        // Quem está com a tarefa em aberto precisa ver a informação nova.
        const abertos = (await client.query(
          `SELECT DISTINCT ta.usuario_id
             FROM help001.tarefa_atribuicoes ta
             JOIN help001.tarefa_destinos td ON td.id = ta.destino_id
            WHERE td.tarefa_id = $1 AND ta.status IN ('PENDENTE', 'EM_ANDAMENTO')`,
          [tarefaId],
        )).rows.map((l) => Number(l.usuario_id)).filter((id) => id !== Number(usuario.id));

        return { alterado: true, tarefa, evento, abertos };
      });

      if (resultado.alterado) {
        const { tarefa, abertos } = resultado;
        avisar(abertos, "tarefa-editada",
          { tarefa_id: tarefaId, titulo: tarefa.titulo, autor: usuario.nome },
          {
            tipo: TIPO.TAREFA_EDITADA,
            tarefa_id: tarefaId,
            mensagem: `#${tarefaId} — ${tarefa.titulo}: ${usuario.nome} alterou a descrição.`,
          });
        const outros = ((await envolvidos(pool, tarefaId))?.todos ?? []).map(Number)
          .filter((id) => id !== Number(usuario.id) && !abertos.includes(id));
        sse.enviar(outros, "tarefa-atualizada", { tarefa_id: tarefaId });
      }
      res.json({ alterado: resultado.alterado, evento: resultado.evento });
    } catch (erro) {
      tratarErro(erro, res, next);
    }
  });

  // POST /api/tarefas/:id/atribuir
  //   { "setor_id": 1, "assunto_id": 2 | null, "assunto_livre": "...", "usuario_ids": [..] }
  // Inclui pessoas de qualquer setor/assunto na tarefa, sem tirar ninguém
  // (diferente do encaminhar). As regras de quem pode receber são as da criação.
  router.post("/:id/atribuir", async (req, res, next) => {
    const tarefaId = idValido(req.params.id);
    const usuario = req.usuarioAtual;
    if (!tarefaId) return res.status(400).json({ erro: "ID inválido." });

    try {
      const resultado = await emTransacao(async (client) => {
        const tarefa = (await client.query(
          `SELECT id, titulo, status, prioridade, criador_id
             FROM help001.tarefas WHERE id = $1 FOR UPDATE`,
          [tarefaId],
        )).rows[0];
        if (!tarefa || !(await podeVerTarefa(client, tarefaId, usuario))) {
          throw erroHttp(404, "Tarefa não encontrada.");
        }

        const atuais = (await client.query(
          `SELECT td.id AS destino_id, td.setor_id, td.assunto_id, td.assunto_livre,
                  ta.id AS atribuicao_id, ta.usuario_id, ta.status
             FROM help001.tarefa_destinos td
             LEFT JOIN help001.tarefa_atribuicoes ta ON ta.destino_id = td.id
            WHERE td.tarefa_id = $1
            FOR UPDATE OF td`,
          [tarefaId],
        )).rows;

        const porDestino = [];
        for (const linha of atuais) {
          let d = porDestino.find((x) => x.destino_id === linha.destino_id);
          if (!d) porDestino.push(d = { ...linha, responsaveis: [] });
          if (linha.atribuicao_id != null) {
            d.responsaveis.push({ usuario_id: linha.usuario_id, status: linha.status });
          }
        }
        if (!podeAtribuir(tarefa, porDestino, usuario)) {
          throw erroHttp(
            ["CANCELADA", "CONCLUIDA"].includes(tarefa.status) ? 409 : 403,
            ["CANCELADA", "CONCLUIDA"].includes(tarefa.status)
              ? "Esta tarefa já foi encerrada."
              : "Só um responsável, quem criou ou o administrador pode atribuir pessoas.",
          );
        }

        // Formato atual: { usuario_ids: [...] } (agrupa pelo setor de cada um).
        // O formato antigo (setor/assunto) continua aceito.
        const novoFormato = Array.isArray(req.body?.usuario_ids) && req.body?.setor_id == null;
        const grupos = novoFormato
          ? await agruparPorSetor(client, req.body.usuario_ids)
          : [await validarDestino(client, req.body)];
        const todosIds = grupos.flatMap((g) => g.usuarioIds);

        // Ninguém fica duas vezes em aberto na mesma tarefa.
        const jaTem = atuais.filter((l) =>
          todosIds.includes(Number(l.usuario_id)) &&
          ["PENDENTE", "EM_ANDAMENTO"].includes(l.status));
        if (jaTem.length) {
          const nomes = (await client.query(
            `SELECT string_agg(nome, ', ' ORDER BY nome) AS nomes FROM help001.usuarios WHERE id = ANY($1::bigint[])`,
            [jaTem.map((l) => l.usuario_id)],
          )).rows[0].nomes;
          throw erroHttp(409, `Já está com esta tarefa em aberto: ${nomes}.`);
        }

        for (const destino of grupos) {
        // Novo formato: o destino do setor (qualquer assunto) ou um "Geral".
        // Antigo: o destino igual (mesmo setor e assunto) ou cria outro.
        let destinoId = novoFormato
          ? await destinoDoSetor(client, tarefaId, destino.setorId)
          : porDestino.find((d) =>
            Number(d.setor_id) === destino.setorId &&
            (destino.assuntoId
              ? Number(d.assunto_id) === destino.assuntoId
              : d.assunto_id == null &&
                String(d.assunto_livre ?? "").toLowerCase() === String(destino.assuntoLivre).toLowerCase()),
          )?.destino_id;

        if (!destinoId) {
          destinoId = (await client.query(
            `INSERT INTO help001.tarefa_destinos (tarefa_id, setor_id, assunto_id, assunto_livre)
             VALUES ($1, $2, $3, $4) RETURNING id`,
            [tarefaId, destino.setorId, destino.assuntoId, destino.assuntoLivre],
          )).rows[0].id;
        }

        for (const usuarioId of destino.usuarioIds) {
          // A constraint atribuicao_unica: quem já esteve neste destino é reaberto.
          await client.query(
            `INSERT INTO help001.tarefa_atribuicoes (destino_id, usuario_id)
             VALUES ($1, $2)
             ON CONFLICT (destino_id, usuario_id) DO UPDATE
                SET status = 'PENDENTE', atribuida_em = now(), aberta_em = NULL,
                    alerta_gestor_em = NULL, prazo_urgente_excedido_em = NULL,
                    planejado_para = NULL, concluida_em = NULL`,
            [destinoId, usuarioId],
          );
        }
        }

        const info = (await client.query(
          `SELECT (SELECT string_agg(nome, ', ' ORDER BY nome) FROM help001.usuarios
                    WHERE id = ANY($1::bigint[])) AS nomes,
                  (SELECT string_agg(nome, ', ' ORDER BY nome) FROM help001.setores
                    WHERE id = ANY($2::bigint[])) AS setor`,
          [todosIds, grupos.map((g) => g.setorId)],
        )).rows[0];

        const evento = (await client.query(
          `INSERT INTO help001.tarefa_historico (tarefa_id, autor_id, acao, detalhes)
           VALUES ($1, $2, 'ATRIBUIDA', $3)
           RETURNING id, acao, detalhes, criado_em`,
          [tarefaId, usuario.id, `Atribuiu a tarefa a ${info.nomes} (${info.setor}).`.slice(0, 1000)],
        )).rows[0];

        return { tarefa, usuarioIds: todosIds, evento, nomes: info.nomes };
      });

      const { tarefa } = resultado;
      avisar(
        resultado.usuarioIds.filter((id) => id !== usuario.id),
        tarefa.prioridade === "URGENTE" ? "urgente-nova" : "tarefa-nova",
        { tarefa_id: tarefaId, titulo: tarefa.titulo, prioridade: tarefa.prioridade, autor: usuario.nome },
        {
          tipo: tarefa.prioridade === "URGENTE" ? TIPO.URGENTE_NOVA : TIPO.TAREFA_NOVA,
          tarefa_id: tarefaId,
          mensagem: `#${tarefaId} — ${tarefa.titulo} (atribuída por ${usuario.nome})`,
        },
      );
      const outros = ((await envolvidos(pool, tarefaId))?.todos ?? []).map(Number)
        .filter((id) => id !== usuario.id && !resultado.usuarioIds.includes(id));
      sse.enviar(outros, "tarefa-atualizada", { tarefa_id: tarefaId });

      res.status(201).json({ evento: resultado.evento, nomes: resultado.nomes });
    } catch (erro) {
      tratarErro(erro, res, next);
    }
  });

  // PATCH /api/tarefas/:id/recorrencia  { "ativa": false }
  // Para a série. Vale para qualquer tarefa da série. Quem pode: quem criou
  // a tarefa modelo ou o administrador.
  router.patch("/:id/recorrencia", async (req, res, next) => {
    const tarefaId = idValido(req.params.id);
    const usuario = req.usuarioAtual;

    if (!tarefaId || req.body?.ativa !== false) {
      return res.status(400).json({ erro: "Envie { ativa: false } para parar a recorrência." });
    }

    try {
      await exigirTarefaVisivel(pool, tarefaId, usuario);

      const { rows } = await pool.query(
        `UPDATE help001.tarefa_recorrencias r
            SET ativa = false
           FROM help001.tarefas t, help001.tarefas modelo
          WHERE t.id = $1
            AND r.id = t.recorrencia_id
            AND modelo.id = r.tarefa_modelo_id
            AND r.ativa
            AND (modelo.criador_id = $2 OR $3::int = 1)
          RETURNING r.id`,
        [tarefaId, usuario.id, usuario.perfil_id],
      );

      if (!rows.length) {
        throw erroHttp(403, "Só quem criou a tarefa (ou o administrador) pode parar esta recorrência ativa.");
      }

      await pool.query(
        `INSERT INTO help001.tarefa_historico (tarefa_id, autor_id, acao, detalhes)
         VALUES ($1, $2, 'RECORRENCIA_ENCERRADA', 'Parou a recorrência: não serão criadas novas ocorrências.')`,
        [tarefaId, usuario.id],
      );

      res.json({ mensagem: "Recorrência encerrada." });
    } catch (erro) {
      tratarErro(erro, res, next);
    }
  });

  // PUT /api/tarefas/:id/recorrencia  { "recorrencia": { frequencia, intervalo,
  //   dias_semana, modo, termina_em, max_ocorrencias } }
  // Edita a regra da série (e reativa, se estava parada). Se a tarefa não é
  // recorrente, passa a ser: ela vira a modelo da nova série.
  // Quem pode: quem criou a tarefa modelo (ou a tarefa) ou o administrador.
  // A mudança vale a partir da próxima data: nunca cria ocorrência para hoje
  // ou para trás.
  router.put("/:id/recorrencia", async (req, res, next) => {
    const tarefaId = idValido(req.params.id);
    const usuario = req.usuarioAtual;
    if (!tarefaId) return res.status(400).json({ erro: "Tarefa inválida." });
    if (!req.body?.recorrencia || typeof req.body.recorrencia !== "object") {
      return res.status(400).json({ erro: "Informe a regra da recorrência." });
    }
    const hoje = new Date().toLocaleDateString("sv-SE", { timeZone: recorrencia.FUSO });
    const NOMES = { DIARIA: "diária", SEMANAL: "semanal", MENSAL: "mensal", ANUAL: "anual" };
    const DIAS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
    const descrever = (d) => {
      const partes = [];
      if (d.frequencia === "DIARIA" && d.dias_semana?.length) {
        partes.push(d.dias_semana.join() === "1,2,3,4,5" ? "dias úteis"
          : `dias ${d.dias_semana.map((x) => DIAS[x]).join(", ")}`);
      } else {
        partes.push(d.intervalo > 1 ? `${NOMES[d.frequencia]} a cada ${d.intervalo}` : NOMES[d.frequencia]);
      }
      partes.push(d.modo === "AO_CONCLUIR" ? "próxima ao concluir" : `próxima em ${dataBr(d.proxima_ocorrencia)}`);
      if (d.termina_em) partes.push(`até ${dataBr(d.termina_em)}`);
      if (d.max_ocorrencias) partes.push(`${d.max_ocorrencias} vezes`);
      return partes.join(", ");
    };

    try {
      const resultado = await emTransacao(async (client) => {
        await exigirTarefaVisivel(client, tarefaId, usuario);
        const { rows: [atual] } = await client.query(
          `SELECT t.id, t.status, t.criador_id, t.recorrencia_id,
                  to_char(COALESCE(t.data_inicio, t.criado_em::date), 'YYYY-MM-DD') AS base_tarefa,
                  r.id AS serie_id, r.ocorrencias_criadas, r.tarefa_modelo_id,
                  modelo.criador_id AS modelo_criador_id,
                  (SELECT to_char(max(o.data_ocorrencia), 'YYYY-MM-DD')
                     FROM help001.tarefas o WHERE o.recorrencia_id = r.id) AS ultima_ocorrencia
             FROM help001.tarefas t
             LEFT JOIN help001.tarefa_recorrencias r ON r.id = t.recorrencia_id
             LEFT JOIN help001.tarefas modelo ON modelo.id = r.tarefa_modelo_id
            WHERE t.id = $1
            FOR UPDATE OF t`,
          [tarefaId],
        );
        const dono = atual.serie_id ? atual.modelo_criador_id : atual.criador_id;
        if (Number(dono) !== Number(usuario.id) && usuario.perfil_id !== PERFIL.ADMINISTRADOR) {
          throw erroHttp(403, "Só quem criou a tarefa (ou o administrador) pode mudar a recorrência.");
        }
        if (!atual.serie_id && atual.status === "CANCELADA") {
          throw erroHttp(409, "Tarefa cancelada não pode virar recorrente.");
        }

        // Âncora: a ocorrência mais recente da série (mantém o dia do mês).
        const ancora = atual.ultima_ocorrencia ?? atual.base_tarefa;
        const { dados, erro } = recorrencia.validarRecorrencia(req.body.recorrencia, ancora);
        if (erro) throw erroHttp(400, erro);
        if (!dados) throw erroHttp(400, "Informe a regra da recorrência.");

        // Nada de ocorrência para hoje ou para trás: avança até depois de hoje.
        let proxima = dados.proxima_ocorrencia;
        const passo = dados.dias_semana ? 1 : dados.intervalo;
        while (proxima <= hoje) {
          proxima = recorrencia.proximaData(proxima, dados.frequencia, passo, dados.dia_mes, dados.dias_semana);
        }
        dados.proxima_ocorrencia = proxima;
        if (dados.termina_em && dados.termina_em < proxima) {
          throw erroHttp(400, `Com essa regra a próxima seria em ${dataBr(proxima)}, depois do término escolhido.`);
        }
        if (dados.max_ocorrencias && atual.serie_id && dados.max_ocorrencias <= atual.ocorrencias_criadas) {
          throw erroHttp(400, `Já foram criadas ${atual.ocorrencias_criadas} ocorrências; informe um número maior.`);
        }

        if (!atual.serie_id) {
          await recorrencia.gravarRecorrencia(client, tarefaId, atual.base_tarefa, dados);
          await registrar(client, tarefaId, usuario.id, "RECORRENCIA_EDITADA",
            `Tornou a tarefa recorrente: ${descrever(dados)}.`);
          return { criada: true };
        }

        await client.query(
          `UPDATE help001.tarefa_recorrencias
              SET frequencia = $2, intervalo = $3, modo = $4, dias_semana = $5::smallint[],
                  proxima_ocorrencia = $6, termina_em = $7, max_ocorrencias = $8,
                  dia_mes = $9, dia_semana = $10, ativa = true
            WHERE id = $1`,
          [atual.serie_id, dados.frequencia, dados.intervalo, dados.modo, dados.dias_semana ?? null,
            dados.proxima_ocorrencia, dados.termina_em, dados.max_ocorrencias,
            dados.dia_mes, dados.dia_semana],
        );
        await registrar(client, tarefaId, usuario.id, "RECORRENCIA_EDITADA",
          `Alterou a recorrência: ${descrever(dados)}.`);
        return { criada: false };
      });

      res.json({ mensagem: resultado.criada ? "A tarefa agora é recorrente." : "Recorrência alterada." });
    } catch (erro) {
      tratarErro(erro, res, next);
    }
  });
};
