// /api/tarefas — Criar tarefa (POST /).
// (Parte de server/routes/tarefas.js, dividido em módulos sem mudar o código.)
const pool = require("../../db");
const { podeGerenciarModelos } = require("../../middleware/auth");
const { avisar, TIPO } = require("../../services/avisos");
const recorrencia = require("../../services/recorrencia");
const {
  idValido,
  dataValida,
  validarDestino,
  itemChecklist,
} = require("./comum");

module.exports = function registrarRotas(router) {

  router.post("/", async (req, res, next) => {
    const titulo =
      typeof req.body?.titulo === "string" ? req.body.titulo.trim() : "";

    const descricao =
      typeof req.body?.descricao === "string" ? req.body.descricao.trim() : "";

    const prioridade = req.body?.prioridade || "NORMAL";
    // Tarefa modelo: sem datas, sem recorrência, sem aviso aos responsáveis.
    const ehModelo = req.body?.modelo === true;
    if (ehModelo && !podeGerenciarModelos(req.usuarioAtual)) {
      return res.status(403).json({ erro: "Só administradores e gestores gerais criam tarefas modelo." });
    }
    const dataInicio = ehModelo ? null : dataValida(req.body?.data_inicio);
    const vencimento = ehModelo ? null : dataValida(req.body?.vencimento);
    // Responsáveis: o Criar tarefa manda só a lista de colaboradores
    // ("responsaveis": [ids]); o servidor agrupa pelo setor de cada um (um
    // destino por setor, assunto "Geral"). O formato antigo ("destinos") continua
    // aceito.
    const responsaveis = req.body?.responsaveis;
    const usaResponsaveis = Array.isArray(responsaveis);
    if (usaResponsaveis && (responsaveis.length < 1 || responsaveis.length > 100
      || responsaveis.some((id) => !idValido(id)) || new Set(responsaveis.map(Number)).size !== responsaveis.length)) {
      return res.status(400).json({ erro: "Escolha de 1 a 100 colaboradores responsáveis (sem repetir)." });
    }
    const destinos = usaResponsaveis ? [] : req.body?.destinos;
    // Checklist: cada item é um texto ou { texto, grupo } (grupo = nome da checklist).
    const checklistBruto = req.body?.checklist ?? [];
    const checklist = Array.isArray(checklistBruto)
      ? checklistBruto.map(itemChecklist)
      : null;
    const checklistValido =
      Array.isArray(checklist) &&
      checklist.length <= 100 &&
      checklist.every(Boolean);

    if (prioridade === "URGENTE" && vencimento) {
      return res.status(400).json({ erro: "Tarefa urgente não tem vencimento: apague a data ou marque Normal." });
    }

    if (
      !titulo ||
      titulo.length > 180 ||
      descricao.length > 20000 ||
      !["NORMAL", "URGENTE"].includes(prioridade) ||
      dataInicio === false ||
      vencimento === false ||
      (dataInicio && vencimento && vencimento < dataInicio) ||
      // Urgente não tem vencimento.
      (prioridade === "URGENTE" && vencimento) ||
      (!usaResponsaveis && (!Array.isArray(destinos) || destinos.length < 1 || destinos.length > 20)) ||
      !checklistValido
    ) {
      return res.status(400).json({
        erro: "Confira os dados da tarefa.",
      });
    }

    // Recorrência opcional. A data base é a data inicial, ou o vencimento,
    // ou hoje; é a partir dela que as próximas ocorrências são calculadas.
    const hoje = new Date().toLocaleDateString("sv-SE", { timeZone: recorrencia.FUSO });
    const baseRecorrencia = dataInicio || vencimento || hoje;
    const { dados: dadosRecorrencia, erro: erroRecorrencia } = ehModelo
      ? { dados: null, erro: null }
      : recorrencia.validarRecorrencia(req.body?.recorrencia, baseRecorrencia);

    if (erroRecorrencia) {
      return res.status(400).json({ erro: erroRecorrencia });
    }

    let client;

    try {
      client = await pool.connect();
      await client.query("BEGIN");

      const destinosValidados = [];

      if (usaResponsaveis) {
        // Um destino por setor dos colaboradores escolhidos (só ativos).
        const { rows: pessoas } = await client.query(
          `SELECT u.id, u.setor_id
             FROM help001.usuarios u
             JOIN help001.setores s ON s.id = u.setor_id AND s.ativo
            WHERE u.id = ANY($1::bigint[]) AND u.ativo
            FOR SHARE OF u`,
          [responsaveis.map(Number)],
        );
        if (pessoas.length !== responsaveis.length) {
          throw Object.assign(new Error("Algum colaborador escolhido está inativo ou não existe mais."), { httpStatus: 400 });
        }
        const porSetor = new Map();
        for (const p of pessoas) {
          if (!porSetor.has(p.setor_id)) porSetor.set(p.setor_id, []);
          porSetor.get(p.setor_id).push(Number(p.id));
        }
        for (const [setorId, usuarioIds] of porSetor) {
          destinosValidados.push({ setorId, assuntoId: null, assuntoLivre: "Geral", usuarioIds });
        }
      } else {
        for (const destino of destinos) {
          destinosValidados.push(await validarDestino(client, destino));
        }
      }

      // Escapa a descrição em texto simples antes de gravá-la em descricao_html.
      const descricaoSegura = descricao
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;")
        .replaceAll("\n", "<br>");

      const tarefaResult = await client.query(
        `INSERT INTO help001.tarefas
           (titulo, descricao_html, criador_id, empresa_origem_id,
            prioridade, data_inicio, vencimento, eh_modelo)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id`,
        [
          titulo,
          descricaoSegura,
          req.usuarioAtual.id,
          req.usuarioAtual.empresa_id,
          prioridade,
          dataInicio,
          vencimento,
          ehModelo,
        ],
      );

      const tarefaId = tarefaResult.rows[0].id;

      for (const destino of destinosValidados) {
        const destinoResult = await client.query(
          `INSERT INTO help001.tarefa_destinos
             (tarefa_id, setor_id, assunto_id, assunto_livre)
           VALUES ($1, $2, $3, $4)
           RETURNING id`,
          [tarefaId, destino.setorId, destino.assuntoId, destino.assuntoLivre],
        );

        for (const usuarioId of destino.usuarioIds) {
          await client.query(
            `INSERT INTO help001.tarefa_atribuicoes
               (destino_id, usuario_id)
             VALUES ($1, $2)`,
            [destinoResult.rows[0].id, usuarioId],
          );
        }
      }

      // Grava o checklist na mesma transação da tarefa.
      for (const [ordem, item] of checklist.entries()) {
        await client.query(
          `INSERT INTO help001.tarefa_checklist
             (tarefa_id, texto, ordem, grupo, criado_por)
           VALUES ($1, $2, $3, $4, $5)`,
          [tarefaId, item.texto, ordem, item.grupo, req.usuarioAtual.id],
        );
      }

      await client.query(
        `INSERT INTO help001.tarefa_historico
           (tarefa_id, autor_id, acao, detalhes)
         VALUES ($1, $2, 'CRIADA', $3)`,
        [tarefaId, req.usuarioAtual.id, ehModelo ? "Tarefa modelo criada" : "Tarefa criada e atribuída"],
      );

      if (dadosRecorrencia) {
        await recorrencia.gravarRecorrencia(client, tarefaId, baseRecorrencia, dadosRecorrencia);
      }

      await client.query("COMMIT");

      if (ehModelo) {
        return res.status(201).json({ id: tarefaId, mensagem: "Tarefa modelo salva." });
      }

      // Avisa os responsáveis: na hora (quem está com o app aberto) e no sino.
      avisar(
        destinosValidados.flatMap((destino) => destino.usuarioIds)
          .filter((id) => id !== req.usuarioAtual.id),
        prioridade === "URGENTE" ? "urgente-nova" : "tarefa-nova",
        { tarefa_id: tarefaId, titulo, prioridade, autor: req.usuarioAtual.nome },
        {
          tipo: prioridade === "URGENTE" ? TIPO.URGENTE_NOVA : TIPO.TAREFA_NOVA,
          tarefa_id: tarefaId,
          mensagem: `#${tarefaId} — ${titulo} (de ${req.usuarioAtual.nome})`,
        },
      );

      return res.status(201).json({
        id: tarefaId,
        mensagem: "Tarefa criada com sucesso.",
      });
    } catch (erro) {
      if (client) {
        await client.query("ROLLBACK").catch(() => {});
      }

      if (erro.httpStatus) {
        return res.status(erro.httpStatus).json({
          erro: erro.message,
        });
      }

      return next(erro);
    } finally {
      client?.release();
    }
  });
};
