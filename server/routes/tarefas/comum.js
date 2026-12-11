// Funções e constantes compartilhadas pelas rotas de /api/tarefas.
// (Parte de server/routes/tarefas.js, dividido em módulos sem mudar o código.)
const pool = require("../../db");
const { PERFIL, podeGerenciarModelos } = require("../../middleware/auth");
const { podeVerTarefa } = require("../../middleware/permissao");

function idValido(valor) {
  const numero = Number(valor);
  return Number.isSafeInteger(numero) && numero > 0 ? numero : null;
}

function dataValida(valor) {
  if (valor == null || valor === "") return null;

  if (typeof valor !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) {
    return false;
  }

  const data = new Date(`${valor}T12:00:00Z`);

  return !Number.isNaN(data.getTime()) &&
    data.toISOString().slice(0, 10) === valor
    ? valor
    : false;
}

// Tarefa modelo: só administrador e GESTORES GERAL (podeGerenciarModelos)
// criam, editam e excluem. Os demais veem e usam como base ("Usar este
// modelo"), sem alterar nada (inclusive anexos, que passam por aqui).
// Além disso, modelo não tem atendimento: não inicia, não conclui, não
// planeja, não encaminha, não tem prazo nem recorrência.
const ROTA_TAREFA = /^\/(\d+)(\/|$)/;
const LIVRE_EM_MODELO = /^\/\d+\/abrir\/?$/;
const ROTA_ATENDIMENTO =
  /^\/(\d+)\/(atribuicoes\/\d+\/(status|planejamento)|encaminhar|vencimento|solicitacoes-prazo|recorrencia|urgente|cancelar)(\/|$)/;

// Confere um destino (setor, assunto e responsáveis) e devolve os dados limpos.
// Usado ao criar a tarefa e ao atribuir mais pessoas depois.
// Lança erro com httpStatus 400 se algo estiver errado.
async function validarDestino(client, destino) {
  const setorId = idValido(destino?.setor_id);

  const assuntoId =
    destino?.assunto_id == null || destino.assunto_id === ""
      ? null
      : idValido(destino.assunto_id);

  const assuntoLivre =
    typeof destino?.assunto_livre === "string"
      ? destino.assunto_livre.trim()
      : "";

  const usuarioIds = destino?.usuario_ids;

  if (
    !setorId ||
    (destino?.assunto_id != null &&
      destino.assunto_id !== "" &&
      !assuntoId) ||
    !Array.isArray(usuarioIds) ||
    usuarioIds.length < 1 ||
    usuarioIds.length > 100 ||
    usuarioIds.some((id) => !idValido(id))
  ) {
    throw Object.assign(new Error("Destino ou responsáveis inválidos."), {
      httpStatus: 400,
    });
  }

  const ids = usuarioIds.map(Number);

  if (new Set(ids).size !== ids.length) {
    throw Object.assign(
      new Error("Há responsáveis repetidos no destino."),
      { httpStatus: 400 },
    );
  }

  const setorResult = await client.query(
    `SELECT id
       FROM help001.setores
      WHERE id = $1 AND ativo = true`,
    [setorId],
  );

  if (!setorResult.rows.length) {
    throw Object.assign(new Error("Setor inválido ou inativo."), {
      httpStatus: 400,
    });
  }

  let assunto = null;

  if (assuntoId) {
    const assuntoResult = await client.query(
      `SELECT id, somente_gestor, permite_responsavel_livre
         FROM help001.assuntos
        WHERE id = $1 AND setor_id = $2 AND ativo = true`,
      [assuntoId, setorId],
    );

    assunto = assuntoResult.rows[0];

    if (!assunto) {
      throw Object.assign(
        new Error("Assunto inválido para o setor escolhido."),
        { httpStatus: 400 },
      );
    }
  }

  // "Outros Assuntos" é armazenado como texto livre, sem assunto_id.
  const usaTextoLivre = !assuntoId || assunto.permite_responsavel_livre;

  if (
    (usaTextoLivre && (!assuntoLivre || assuntoLivre.length > 150)) ||
    (!usaTextoLivre && assuntoLivre)
  ) {
    throw Object.assign(
      new Error("Informe o assunto corretamente para este destino."),
      { httpStatus: 400 },
    );
  }

  // Perfil coringa (recebe_qualquer_assunto) pode receber em qualquer setor e
  // assunto; perfil que enxerga todos os setores conta como gestor.
  const usuariosResult = await client.query(
    `SELECT u.id, u.setor_id, u.perfil_id,
            p.recebe_qualquer_assunto AS coringa,
            (p.eh_gestor OR p.ve_todos_setores) AS gestor
       FROM help001.usuarios u
       JOIN help001.usuario_acesso p ON p.usuario_id = u.id
      WHERE u.id = ANY($1::bigint[]) AND u.ativo = true
      FOR SHARE OF u`,
    [ids],
  );

  if (
    usuariosResult.rows.length !== ids.length ||
    usuariosResult.rows.some(
      (usuario) =>
        (usuario.setor_id !== setorId && !usuario.coringa) ||
        (assunto?.somente_gestor && !usuario.gestor && !usuario.coringa),
    )
  ) {
    throw Object.assign(
      new Error("Selecione responsáveis ativos e elegíveis do setor."),
      { httpStatus: 400 },
    );
  }

  const precisamVinculo = usuariosResult.rows
    .filter((usuario) => !usuario.coringa)
    .map((usuario) => Number(usuario.id));

  if (assunto && !assunto.permite_responsavel_livre && precisamVinculo.length) {
    const vinculosResult = await client.query(
      `SELECT usuario_id
         FROM help001.assunto_responsaveis
        WHERE assunto_id = $1
          AND usuario_id = ANY($2::bigint[])`,
      [assuntoId, precisamVinculo],
    );

    if (vinculosResult.rows.length !== precisamVinculo.length) {
      throw Object.assign(
        new Error("Um responsável não está vinculado ao assunto."),
        { httpStatus: 400 },
      );
    }
  }

  return {
    setorId,
    assuntoId: usaTextoLivre ? null : assuntoId,
    assuntoLivre: usaTextoLivre ? assuntoLivre : null,
    usuarioIds: ids,
  };
}

// GET /api/tarefas/caixa?caixa=recebidas|enviadas&filtro=...&busca=...&pagina=1
// Caixa de entrada: recebidas (minhas atribuições) ou enviadas (que criei).
// Filtros: tudo, abertas, concluidas, atrasadas, urgentes, normais, sem_data.
const FILTROS_CAIXA = new Set([
  "tudo", "abertas", "concluidas", "canceladas", "atrasadas", "urgentes", "normais", "sem_data",
  "modelos",
]);
const POR_PAGINA = 50;

// Ordenação pelo cabeçalho da lista (?ordem=coluna&direcao=asc|desc).
// Só colunas desta lista; sem ordem, vale a ordem padrão (urgentes abertas primeiro).
const ORDEM_CAIXA = {
  recebidas: {
    numero: "t.id", titulo: "t.titulo", pessoa: "criador.nome", filial: "empresa.nome",
    vencimento: "t.vencimento", data: "ta.atribuida_em", situacao: "ta.status",
    prazo: "LEAST(ta.planejado_para, lem.lembrete, t.vencimento)", conclusao: "ta.concluida_em",
  },
  enviadas: {
    numero: "t.id", titulo: "t.titulo", pessoa: "responsaveis", filial: "empresa.nome",
    vencimento: "t.vencimento", data: "t.criado_em", situacao: "t.status",
    prazo: "LEAST(lem.lembrete, t.vencimento)", conclusao: "t.concluido_em",
  },
};

// ---------------------------------------------------------------------------
// Ações sobre uma tarefa (detalhe, quadro e caixa de entrada)
// ---------------------------------------------------------------------------

function erroHttp(status, mensagem) {
  return Object.assign(new Error(mensagem), { httpStatus: status });
}

// Executa fn(client) dentro de BEGIN/COMMIT, com ROLLBACK em qualquer erro.
async function emTransacao(fn) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const resultado = await fn(client);
    await client.query("COMMIT");
    return resultado;
  } catch (erro) {
    await client.query("ROLLBACK").catch(() => {});
    throw erro;
  } finally {
    client.release();
  }
}

function tratarErro(erro, res, next) {
  if (erro.httpStatus) {
    return res.status(erro.httpStatus).json({ erro: erro.message });
  }
  return next(erro);
}

function diaBr(data) {
  return data ? data.split("-").reverse().join("/") : "sem data";
}

// Criador e responsáveis ativos, para os avisos em tempo real.
// Quem pode ser mencionado com @ numa tarefa: quem criou, quem recebeu
// (inclusive quem repassou) e os gestores dos setores de destino. Só ativos.
async function pessoasMencionaveis(db, tarefaId) {
  const { rows } = await db.query(
    `SELECT DISTINCT u.id, u.nome, s.nome AS setor
       FROM help001.usuarios u
       JOIN help001.setores s ON s.id = u.setor_id
       JOIN help001.usuario_acesso acesso ON acesso.usuario_id = u.id
      WHERE u.ativo
        AND (
          u.id = (SELECT criador_id FROM help001.tarefas WHERE id = $1)
          OR u.id IN (SELECT ta.usuario_id
                        FROM help001.tarefa_destinos td
                        JOIN help001.tarefa_atribuicoes ta ON ta.destino_id = td.id
                       WHERE td.tarefa_id = $1 AND ta.status <> 'CANCELADA')
          OR (acesso.eh_gestor AND u.setor_id IN (
                SELECT setor_id FROM help001.tarefa_destinos WHERE tarefa_id = $1))
          OR acesso.ve_todos_setores
        )
      ORDER BY u.nome`,
    [tarefaId],
  );
  return rows.map((linha) => ({ ...linha, id: Number(linha.id) }));
}

// Destino da tarefa para um setor (sem assunto: "Geral"). Reaproveita o
// primeiro destino que a tarefa já tem nesse setor ou cria um.
async function destinoDoSetor(client, tarefaId, setorId) {
  const existente = (await client.query(
    `SELECT id FROM help001.tarefa_destinos WHERE tarefa_id = $1 AND setor_id = $2 ORDER BY id LIMIT 1`,
    [tarefaId, setorId],
  )).rows[0];
  if (existente) return existente.id;
  return (await client.query(
    `INSERT INTO help001.tarefa_destinos (tarefa_id, setor_id, assunto_id, assunto_livre)
     VALUES ($1, $2, NULL, 'Geral') RETURNING id`,
    [tarefaId, setorId],
  )).rows[0].id;
}

// Colaboradores ativos escolhidos, agrupados pelo setor de cada um.
// Devolve [{ setorId, usuarioIds }] ou lança 400 se algum não serve.
async function agruparPorSetor(client, ids) {
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 100
    || ids.some((id) => !idValido(id)) || new Set(ids.map(Number)).size !== ids.length) {
    throw erroHttp(400, "Escolha de 1 a 100 colaboradores (sem repetir).");
  }
  const { rows } = await client.query(
    `SELECT u.id, u.setor_id
       FROM help001.usuarios u
       JOIN help001.setores s ON s.id = u.setor_id AND s.ativo
      WHERE u.id = ANY($1::bigint[]) AND u.ativo
      FOR SHARE OF u`,
    [ids.map(Number)],
  );
  if (rows.length !== ids.length) throw erroHttp(400, "Algum colaborador escolhido está inativo ou não existe mais.");
  const porSetor = new Map();
  for (const p of rows) {
    if (!porSetor.has(p.setor_id)) porSetor.set(p.setor_id, []);
    porSetor.get(p.setor_id).push(Number(p.id));
  }
  return [...porSetor].map(([setorId, usuarioIds]) => ({ setorId: Number(setorId), usuarioIds }));
}

// Quem é avisado pelo @TODOS: só quem está vinculado à tarefa — quem criou
// e os responsáveis (a fazer, em andamento ou concluída). Gestores que só
// enxergam a tarefa ficam de fora. Só usuários ativos.
async function vinculadosTarefa(db, tarefaId) {
  const { rows } = await db.query(
    `SELECT DISTINCT u.id
       FROM help001.usuarios u
      WHERE u.ativo
        AND (u.id = (SELECT criador_id FROM help001.tarefas WHERE id = $1)
             OR u.id IN (SELECT ta.usuario_id
                           FROM help001.tarefa_destinos td
                           JOIN help001.tarefa_atribuicoes ta ON ta.destino_id = td.id
                          WHERE td.tarefa_id = $1
                            AND ta.status IN ('PENDENTE', 'EM_ANDAMENTO', 'CONCLUIDA')))`,
    [tarefaId],
  );
  return rows.map((linha) => Number(linha.id));
}

// "@TODOS" no texto (sem diferenciar maiúsculas), como palavra solta.
const MENCAO_TODOS = /(^|[\s(])@todos(?![\p{L}\d])/iu;

// Item de checklist vindo do navegador: "texto" ou { texto, grupo }.
// Devolve { texto, grupo } limpo, ou null se for inválido.
function itemChecklist(entrada) {
  const texto = typeof entrada === "string" ? entrada : entrada?.texto;
  const grupoBruto = typeof entrada === "object" && entrada ? entrada.grupo : null;
  if (typeof texto !== "string") return null;
  const limpo = texto.trim();
  if (!limpo || limpo.length > 255) return null;
  if (grupoBruto != null && typeof grupoBruto !== "string") return null;
  const grupo = (grupoBruto ?? "").trim();
  if (grupo.length > 80) return null;
  return { texto: limpo, grupo: grupo || null };
}

async function envolvidos(db, tarefaId) {
  const { rows } = await db.query(
    `SELECT t.criador_id, t.titulo, t.prioridade,
            COALESCE(array_agg(DISTINCT ta.usuario_id)
              FILTER (WHERE ta.status IN ('PENDENTE', 'EM_ANDAMENTO', 'CONCLUIDA')),
              '{}') AS responsaveis
       FROM help001.tarefas t
       LEFT JOIN help001.tarefa_destinos td ON td.tarefa_id = t.id
       LEFT JOIN help001.tarefa_atribuicoes ta ON ta.destino_id = td.id
      WHERE t.id = $1
      GROUP BY t.id`,
    [tarefaId],
  );
  const linha = rows[0];
  if (!linha) return null;
  return {
    ...linha,
    todos: [linha.criador_id, ...linha.responsaveis.map(Number)],
  };
}

async function exigirTarefaVisivel(db, tarefaId, usuario) {
  if (!tarefaId) throw erroHttp(400, "ID de tarefa inválido.");
  if (!(await podeVerTarefa(db, tarefaId, usuario))) {
    throw erroHttp(404, "Tarefa não encontrada.");
  }
}

// DELETE /api/tarefas/:id/checklist/:itemId          — exclui um item
// DELETE /api/tarefas/:id/checklist?grupo=Nome         — exclui a checklist inteira
// Só quem criou o item pode excluí-lo; a checklist inteira, só se todos os
// itens dela forem dessa pessoa. Fica registrado no histórico.
async function excluirChecklist(req, res, next) {
  const tarefaId = idValido(req.params.id);
  const itemId = req.params.itemId ? idValido(req.params.itemId) : null;
  const grupo = typeof req.query.grupo === "string" ? req.query.grupo.trim() : "";
  const usuario = req.usuarioAtual;

  if (!tarefaId || (req.params.itemId && !itemId) || (!itemId && !grupo)) {
    return res.status(400).json({ erro: "Informe o item ou a checklist a excluir." });
  }

  try {
    await exigirTarefaVisivel(pool, tarefaId, usuario);

    const resultado = await emTransacao(async (client) => {
      const tarefa = await client.query(
        `SELECT status FROM help001.tarefas WHERE id = $1 FOR UPDATE`,
        [tarefaId],
      );
      if (tarefa.rows[0].status === "CANCELADA") {
        throw erroHttp(409, "Esta tarefa foi cancelada.");
      }

      const itens = (await client.query(
        `SELECT id, texto, grupo, criado_por
           FROM help001.tarefa_checklist
          WHERE tarefa_id = $1
            AND (($2::bigint IS NOT NULL AND id = $2) OR ($2::bigint IS NULL AND grupo = $3))
          FOR UPDATE`,
        [tarefaId, itemId, grupo],
      )).rows;

      if (!itens.length) throw erroHttp(404, "Item não encontrado.");
      if (itens.some((item) => Number(item.criado_por) !== usuario.id)) {
        throw erroHttp(403, itemId
          ? "Só quem criou este item pode excluí-lo."
          : "Só dá para excluir a checklist inteira se todos os itens forem seus.");
      }

      await client.query(
        `DELETE FROM help001.tarefa_checklist WHERE id = ANY($1::bigint[])`,
        [itens.map((item) => item.id)],
      );

      const detalhes = itemId
        ? (itens[0].grupo
            ? `Excluiu o item "${itens[0].texto}" de ${itens[0].grupo}`
            : `Excluiu o item: ${itens[0].texto}`)
        : `Excluiu a checklist ${grupo} (${itens.length} ${itens.length === 1 ? "item" : "itens"})`;

      const evento = await client.query(
        `INSERT INTO help001.tarefa_historico (tarefa_id, autor_id, acao, detalhes)
         VALUES ($1, $2, 'CHECKLIST_EXCLUIDO', $3)
         RETURNING id, acao, detalhes, criado_em`,
        [tarefaId, usuario.id, detalhes],
      );

      return { excluidos: itens.length, evento: evento.rows[0] };
    });

    res.json(resultado);
  } catch (erro) {
    tratarErro(erro, res, next);
  }
}

// Quem pode tirar uma pessoa da tarefa: quem criou, o administrador, o gestor
// do setor daquele destino e perfis que enxergam todos os setores. Só vale
// para quem ainda está com a tarefa em aberto (pendente ou em andamento).
function podeRemoverPessoa(usuario, tarefa, atribuicao) {
  if (["CANCELADA", "CONCLUIDA"].includes(tarefa.status)) return false;
  if (!["PENDENTE", "EM_ANDAMENTO"].includes(atribuicao.status)) return false;
  return usuario.perfil_id === PERFIL.ADMINISTRADOR ||
    usuario.ve_todos_setores === true ||
    Number(tarefa.criador_id) === Number(usuario.id) ||
    (usuario.perfil_id === PERFIL.GESTOR && Number(usuario.setor_id) === Number(atribuicao.setor_id));
}

// Quem pode incluir mais pessoas numa tarefa em aberto: um responsável atual,
// quem criou, o administrador ou um perfil que enxerga todos os setores.
// Em tarefa modelo, só quem gerencia modelos altera algo; os demais só veem
// e usam como base.
function ajustarPermissoesModelo(tarefa, usuario, permissoes) {
  if (!tarefa.eh_modelo) return permissoes;
  const gerencia = podeGerenciarModelos(usuario) && tarefa.status !== "CANCELADA";
  return {
    ...permissoes,
    pode_participar: gerencia,
    pode_editar_titulo: gerencia,
    pode_editar_descricao: gerencia,
    pode_atribuir: gerencia,
    pode_cancelar: gerencia,
    pode_responder_prazo: false,
  };
}

function podeAtribuir(tarefa, destinos, usuario) {
  if (["CANCELADA", "CONCLUIDA"].includes(tarefa.status)) return false;
  if (usuario.perfil_id === PERFIL.ADMINISTRADOR || usuario.ve_todos_setores === true) return true;
  if (Number(tarefa.criador_id) === Number(usuario.id)) return true;
  return destinos.some((d) => d.responsaveis.some((r) =>
    Number(r.usuario_id) === Number(usuario.id) &&
    ["PENDENTE", "EM_ANDAMENTO", "CONCLUIDA"].includes(r.status)));
}

// ===========================================================================
// Melhorias de 26/11: cancelar, vencimento, pedidos de prazo e checklist.
// ===========================================================================

const ehEmitente = (tarefa, usuario) =>
  Number(tarefa.criador_id) === Number(usuario.id) ||
  usuario.perfil_id === PERFIL.ADMINISTRADOR;

function dataBr(iso) {
  return iso ? iso.split("-").reverse().join("/") : "sem vencimento";
}

function textoLimpo(valor, max) {
  return typeof valor === "string" ? valor.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

// Data "YYYY-MM-DD", null/"" (= sem data) ou undefined (inválida).
function dataOuNulo(valor) {
  if (valor === null || valor === "") return null;
  return dataValida(valor) ?? undefined;
}

async function responsaveisEmAberto(db, tarefaId) {
  const { rows } = await db.query(
    `SELECT DISTINCT ta.usuario_id
       FROM help001.tarefa_atribuicoes ta
       JOIN help001.tarefa_destinos td ON td.id = ta.destino_id
      WHERE td.tarefa_id = $1 AND ta.status IN ('PENDENTE', 'EM_ANDAMENTO')`,
    [tarefaId],
  );
  return rows.map((l) => Number(l.usuario_id));
}

async function registrar(db, tarefaId, autorId, acao, detalhes) {
  return (await db.query(
    `INSERT INTO help001.tarefa_historico (tarefa_id, autor_id, acao, detalhes)
     VALUES ($1, $2, $3, $4)
     RETURNING id, acao, detalhes, criado_em`,
    [tarefaId, autorId, acao, String(detalhes).slice(0, 1000)],
  )).rows[0];
}

// Troca o vencimento dentro de uma transação (confere data inicial).
// Urgente não tem vencimento: ao colocar data numa urgente, ela vira Normal.
// Devolve true quando a prioridade mudou.
async function gravarVencimento(client, tarefa, novo) {
  if (novo && tarefa.data_inicio && novo < tarefa.data_inicio) {
    throw erroHttp(400, `O vencimento não pode ser antes da data inicial (${dataBr(tarefa.data_inicio)}).`);
  }
  const { rows } = await client.query(
    `UPDATE help001.tarefas t
        SET vencimento = $2,
            prioridade = CASE WHEN $2::date IS NOT NULL THEN 'NORMAL' ELSE t.prioridade END
       FROM help001.tarefas antes
      WHERE t.id = $1 AND antes.id = t.id
      RETURNING antes.prioridade AS era`,
    [tarefa.id, novo],
  );
  return Boolean(novo) && rows[0]?.era === "URGENTE";
}

async function tarefaParaPrazo(client, tarefaId, usuario) {
  const tarefa = (await client.query(
    `SELECT id, titulo, status, criador_id,
            to_char(vencimento, 'YYYY-MM-DD') AS vencimento,
            to_char(data_inicio, 'YYYY-MM-DD') AS data_inicio
       FROM help001.tarefas WHERE id = $1 FOR UPDATE`,
    [tarefaId],
  )).rows[0];
  if (!tarefa || !(await podeVerTarefa(client, tarefaId, usuario))) {
    throw erroHttp(404, "Tarefa não encontrada.");
  }
  if (["CANCELADA", "CONCLUIDA"].includes(tarefa.status)) {
    throw erroHttp(409, "Esta tarefa já foi encerrada.");
  }
  return tarefa;
}

// ---------- Checklist: ordem, pessoas e lembrete ----------

// Quem pode configurar um item (vincular pessoas): quem criou a tarefa, quem
// criou o item e o administrador.
async function itemParaConfigurar(client, tarefaId, itemId, usuario) {
  const tarefa = (await client.query(
    `SELECT id, titulo, status, criador_id FROM help001.tarefas WHERE id = $1 FOR UPDATE`,
    [tarefaId],
  )).rows[0];
  if (!tarefa || !(await podeVerTarefa(client, tarefaId, usuario))) {
    throw erroHttp(404, "Tarefa não encontrada.");
  }
  if (tarefa.status === "CANCELADA") throw erroHttp(409, "Esta tarefa foi cancelada.");
  const item = (await client.query(
    `SELECT id, texto, criado_por FROM help001.tarefa_checklist WHERE id = $1 AND tarefa_id = $2`,
    [itemId, tarefaId],
  )).rows[0];
  if (!item) throw erroHttp(404, "Item não encontrado.");
  return { tarefa, item };
}

module.exports = {
  idValido,
  dataValida,
  ROTA_TAREFA,
  LIVRE_EM_MODELO,
  ROTA_ATENDIMENTO,
  validarDestino,
  FILTROS_CAIXA,
  POR_PAGINA,
  ORDEM_CAIXA,
  erroHttp,
  emTransacao,
  tratarErro,
  diaBr,
  pessoasMencionaveis,
  destinoDoSetor,
  agruparPorSetor,
  vinculadosTarefa,
  MENCAO_TODOS,
  itemChecklist,
  envolvidos,
  exigirTarefaVisivel,
  excluirChecklist,
  podeRemoverPessoa,
  ajustarPermissoesModelo,
  podeAtribuir,
  ehEmitente,
  dataBr,
  textoLimpo,
  dataOuNulo,
  responsaveisEmAberto,
  registrar,
  gravarVencimento,
  tarefaParaPrazo,
  itemParaConfigurar,
};
