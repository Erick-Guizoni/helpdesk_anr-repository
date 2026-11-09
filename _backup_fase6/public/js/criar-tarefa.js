import { requisitar } from '/js/api.js';

function criarCampo(rotulo, elemento) {
  const label = document.createElement("label");
  label.className = "criar-tarefa-campo";

  const texto = document.createElement("span");
  texto.textContent = rotulo;

  label.append(texto, elemento);
  return label;
}

function preencherSelect(select, itens, placeholder) {
  select.replaceChildren(new Option(placeholder, ""));

  for (const item of itens) {
    select.append(new Option(item.nome, String(item.id)));
  }
}

export async function abrirCriarTarefa() {
  // Evita abrir duas instâncias ao clicar repetidamente.
  if (document.querySelector("#modal-criar-tarefa")) return;

  const dialog = document.createElement("dialog");
  dialog.id = "modal-criar-tarefa";
  dialog.className = "modal-criar-tarefa";

  dialog.innerHTML = `
    <form id="form-criar-tarefa">
      <header class="criar-tarefa-topo">
        <div>
          <p class="criar-tarefa-etiqueta">HELPDESK ANR</p>
          <h2>Criar tarefa</h2>
        </div>
        <button type="button" class="criar-tarefa-fechar"
                aria-label="Fechar modal">×</button>
      </header>

      <div class="criar-tarefa-corpo">
        <div class="criar-tarefa-principal">
          <label class="criar-tarefa-campo">
            <span>Nome da tarefa *</span>
            <input name="titulo" maxlength="180" required
                   placeholder="Ex.: Solicitar assinatura de contrato">
          </label>

          <section class="criar-tarefa-destinos">
            <div class="criar-tarefa-linha-titulo">
              <div>
                <h3>Destinos e responsáveis</h3>
                <p>Escolha o setor, o assunto e pelo menos um responsável.</p>
              </div>
              <button type="button" id="adicionar-destino"
                      class="criar-tarefa-secundario">
                + Adicionar destino
              </button>
            </div>
            <div id="lista-destinos"></div>
          </section>
        </div>

        <section class="criar-tarefa-descricao">
          <label class="criar-tarefa-campo">
            <span>Descrição</span>
            <textarea name="descricao" maxlength="20000" rows="12"
                      placeholder="Descreva o que precisa ser feito"></textarea>
          </label>

          <section class="criar-tarefa-checklist">
            <div class="criar-tarefa-linha-titulo">
              <h3>Checklist</h3>
              <button type="button" id="adicionar-checklist"
                      class="criar-tarefa-secundario">
                + Adicionar item
              </button>
            </div>
            <div id="lista-checklist"></div>
            <p>Opcional. Até 100 itens, com no máximo 255 caracteres cada.</p>
          </section>
        </section>

        <aside class="criar-tarefa-lateral">
          <label class="criar-tarefa-campo">
            <span>Prioridade</span>
            <select name="prioridade">
              <option value="NORMAL">Normal</option>
              <option value="URGENTE">Urgente</option>
            </select>
          </label>

          <label class="criar-tarefa-campo">
            <span>Data inicial</span>
            <input name="data_inicio" type="date">
          </label>

          <label class="criar-tarefa-campo">
            <span>Vencimento</span>
            <input name="vencimento" type="date">
          </label>

          <p class="criar-tarefa-nota">
            Urgência e atraso são coisas diferentes. A prioridade não altera
            automaticamente a data de vencimento.
          </p>
        </aside>
      </div>

      <p id="criar-tarefa-mensagem" role="status" aria-live="polite"></p>

      <footer class="criar-tarefa-rodape">
        <button type="button" class="criar-tarefa-cancelar">Cancelar</button>
        <button type="submit" class="criar-tarefa-salvar">Salvar tarefa</button>
      </footer>
    </form>
  `;

  document.body.append(dialog);
  dialog.showModal();

  const form = dialog.querySelector("form");
  const lista = dialog.querySelector("#lista-destinos");
  const listaChecklist = dialog.querySelector("#lista-checklist");
  const mensagem = dialog.querySelector("#criar-tarefa-mensagem");
  const salvar = dialog.querySelector(".criar-tarefa-salvar");
  const adicionar = dialog.querySelector("#adicionar-destino");
  const adicionarChecklist = dialog.querySelector("#adicionar-checklist");

  function fechar() {
    dialog.close();
    dialog.remove();
  }

  dialog.querySelector(".criar-tarefa-fechar")
    .addEventListener("click", fechar);

  dialog.querySelector(".criar-tarefa-cancelar")
    .addEventListener("click", fechar);

  dialog.addEventListener("close", () => dialog.remove());

  dialog.addEventListener("click", (evento) => {
    if (evento.target === dialog) fechar();
  });

  function adicionarItemChecklist() {
    if (listaChecklist.children.length >= 100) return;

    const linha = document.createElement("div");
    linha.className = "criar-tarefa-item-checklist";

    const input = document.createElement("input");
    input.type = "text";
    input.maxLength = 255;
    input.placeholder = "Descreva o item do checklist";
    input.setAttribute("aria-label", "Item do checklist");

    const remover = document.createElement("button");
    remover.type = "button";
    remover.className = "criar-tarefa-remover";
    remover.textContent = "Remover";
    remover.setAttribute("aria-label", "Remover item do checklist");

    remover.addEventListener("click", () => {
      linha.remove();
      adicionarChecklist.disabled = false;
    });

    linha.append(input, remover);
    listaChecklist.append(linha);

    adicionarChecklist.disabled = listaChecklist.children.length >= 100;
    input.focus();
  }

  adicionarChecklist.addEventListener("click", adicionarItemChecklist);

  let catalogo;

  try {
    catalogo = await requisitar("/api/tarefas/catalogo");
  } catch (erro) {
    // O usuário pode ter fechado o modal enquanto a requisição carregava.
    if (dialog.isConnected) {
      mensagem.textContent = erro.message;
      adicionar.disabled = true;
      salvar.disabled = true;
    }
    return;
  }

  if (!dialog.isConnected) return;

  function adicionarDestino() {
    if (lista.children.length >= 20) return;

    const bloco = document.createElement("section");
    bloco.className = "criar-tarefa-destino";

    const cabecalho = document.createElement("div");
    cabecalho.className = "criar-tarefa-linha-titulo";

    const subtitulo = document.createElement("h4");
    subtitulo.textContent = `Destino ${lista.children.length + 1}`;

    const remover = document.createElement("button");
    remover.type = "button";
    remover.className = "criar-tarefa-remover";
    remover.textContent = "Remover";

    remover.addEventListener("click", () => {
      bloco.remove();

      [...lista.children].forEach((elemento, indice) => {
        elemento.querySelector("h4").textContent = `Destino ${indice + 1}`;
      });

      adicionar.disabled = false;
    });

    cabecalho.append(subtitulo, remover);

    const campos = document.createElement("div");
    campos.className = "criar-tarefa-grade-destino";

    const setor = document.createElement("select");
    setor.required = true;
    preencherSelect(setor, catalogo.setores, "Selecione o setor...");

    const assunto = document.createElement("select");
    assunto.required = true;
    preencherSelect(assunto, [], "Escolha primeiro o setor...");

    const assuntoLivre = document.createElement("input");
    assuntoLivre.maxLength = 150;
    assuntoLivre.placeholder = "Descreva o assunto";

    const campoLivre = criarCampo("Qual é o assunto? *", assuntoLivre);
    campoLivre.hidden = true;

    const responsaveis = document.createElement("div");
    responsaveis.className = "criar-tarefa-responsaveis";

    const campoResponsaveis = document.createElement("div");
    campoResponsaveis.className = "criar-tarefa-campo";

    const tituloResponsaveis = document.createElement("span");
    tituloResponsaveis.textContent = "Responsáveis *";

    campoResponsaveis.append(tituloResponsaveis, responsaveis);

    campos.append(
      criarCampo("Setor *", setor),
      criarCampo("Assunto *", assunto),
      campoLivre,
      campoResponsaveis,
    );

    bloco.append(cabecalho, campos);
    lista.append(bloco);

    function atualizarResponsaveis() {
      responsaveis.replaceChildren();

      const assuntoSelecionado = catalogo.assuntos.find(
        (item) => String(item.id) === assunto.value,
      );

      const livre = Boolean(
        assuntoSelecionado?.permite_responsavel_livre,
      );

      campoLivre.hidden = !livre;
      assuntoLivre.required = livre;

      if (!livre) assuntoLivre.value = "";
      if (!assuntoSelecionado) return;

      // O JOIN no catálogo pode repetir usuários. Deduplicamos pelo ID.
      const candidatos = new Map();

      for (const usuario of catalogo.usuarios) {
        if (Number(usuario.setor_id) !== Number(setor.value)) continue;

        if (
          assuntoSelecionado.somente_gestor &&
          Number(usuario.perfil_id) !== 2
        ) {
          continue;
        }

        if (
          !livre &&
          Number(usuario.assunto_id) !== Number(assuntoSelecionado.id)
        ) {
          continue;
        }

        candidatos.set(Number(usuario.id), usuario);
      }

      if (candidatos.size === 0) {
        const vazio = document.createElement("p");
        vazio.textContent =
          "Nenhum responsável disponível para este assunto.";
        responsaveis.append(vazio);
        return;
      }

      for (const usuario of candidatos.values()) {
        const label = document.createElement("label");
        label.className = "criar-tarefa-pessoa";

        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.value = String(usuario.id);

        const nome = document.createElement("span");
        nome.textContent = usuario.nome;

        label.append(checkbox, nome);
        responsaveis.append(label);
      }
    }

    setor.addEventListener("change", () => {
      const assuntosDoSetor = catalogo.assuntos.filter(
        (item) => Number(item.setor_id) === Number(setor.value),
      );

      preencherSelect(
        assunto,
        assuntosDoSetor,
        "Selecione o assunto...",
      );

      assuntoLivre.value = "";
      atualizarResponsaveis();
    });

    assunto.addEventListener("change", atualizarResponsaveis);

    // Referências usadas ao montar o corpo da requisição.
    bloco.camposTarefa = {
      setor,
      assunto,
      assuntoLivre,
      responsaveis,
    };

    adicionar.disabled = lista.children.length >= 20;
  }

  adicionar.addEventListener("click", adicionarDestino);
  adicionarDestino();

  form.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    mensagem.textContent = "";

    const destinos = [];

    for (const bloco of lista.children) {
      const { setor, assunto, assuntoLivre, responsaveis } =
        bloco.camposTarefa;

      const assuntoSelecionado = catalogo.assuntos.find(
        (item) =>
          String(item.id) === assunto.value &&
          Number(item.setor_id) === Number(setor.value),
      );

      const usuarioIds = [
        ...responsaveis.querySelectorAll('input[type="checkbox"]:checked'),
      ].map((input) => Number(input.value));

      if (!setor.value || !assuntoSelecionado || !usuarioIds.length) {
        mensagem.textContent =
          "Escolha setor, assunto e pelo menos um responsável em cada destino.";
        return;
      }

      const livre = Boolean(
        assuntoSelecionado.permite_responsavel_livre,
      );

      if (livre && !assuntoLivre.value.trim()) {
        mensagem.textContent =
          "Informe o assunto específico em “Outros Assuntos”.";
        assuntoLivre.focus();
        return;
      }

      destinos.push({
        setor_id: Number(setor.value),
        // Para “Outros Assuntos”, o backend exige assunto_id nulo.
        assunto_id: livre ? null : Number(assunto.value),
        assunto_livre: livre ? assuntoLivre.value.trim() : "",
        usuario_ids: usuarioIds,
      });
    }

    if (!destinos.length) {
      mensagem.textContent = "Adicione pelo menos um destino.";
      return;
    }

    const checklist = [
      ...listaChecklist.querySelectorAll("input"),
    ].map((input) => input.value.trim());

    const indiceVazio = checklist.findIndex((texto) => !texto);

    if (indiceVazio !== -1) {
      mensagem.textContent =
        "Preencha ou remova os itens vazios do checklist.";

      listaChecklist.querySelectorAll("input")[indiceVazio].focus();
      return;
    }

    const dados = new FormData(form);

    const corpo = {
      titulo: String(dados.get("titulo") || "").trim(),
      descricao: String(dados.get("descricao") || "").trim(),
      prioridade: String(dados.get("prioridade") || "NORMAL"),
      data_inicio: dados.get("data_inicio") || null,
      vencimento: dados.get("vencimento") || null,
      destinos,
      checklist,
    };

    salvar.disabled = true;
    mensagem.textContent = "Salvando tarefa...";

    try {
      const resultado = await requisitar("/api/tarefas", {
        method: "POST",
        body: JSON.stringify(corpo),
      });

      fechar();
      alert(`Tarefa #${resultado.id} criada com sucesso.`);
    } catch (erro) {
      mensagem.textContent = erro.message;
      salvar.disabled = false;
    }
  });
}
