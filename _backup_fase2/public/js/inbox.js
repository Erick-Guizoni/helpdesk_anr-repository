function formatarData(valor) {
  if (!valor) return 'Sem data';

  const data = new Date(valor);
  if (Number.isNaN(data.getTime())) return 'Sem data';

  return data.toLocaleString('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short'
  });
}

export async function carregarInbox(conteudo, tarefas) {
  const titulo = document.createElement('h1');
  titulo.textContent = 'Caixa de entrada';

  const lista = document.createElement('div');
  lista.className = 'lista-inbox';

  if (!tarefas.length) {
    const vazio = document.createElement('p');
    vazio.textContent = 'Nenhuma tarefa atribuída a você.';
    lista.append(vazio);
  }

  for (const tarefa of tarefas) {
    const item = document.createElement('article');
    item.className = 'item-inbox';

        item.tabIndex = 0;
    item.setAttribute("role", "button");
    item.setAttribute(
      "aria-label",
      `Abrir detalhes da tarefa ${tarefa.tarefa_id}`,
    );

    async function abrir() {
      const { abrirDetalheTarefa } = await import("/js/detalhe-tarefa.js");
      await abrirDetalheTarefa(tarefa.tarefa_id);
    }

    item.addEventListener("click", abrir);
    item.addEventListener("keydown", (evento) => {
      if (evento.key === "Enter" || evento.key === " ") {
        evento.preventDefault();
        abrir();
      }
    });

    const nome = document.createElement('h2');
    nome.textContent = `#${tarefa.tarefa_id} — ${tarefa.titulo}`;

    const origem = document.createElement('p');
    origem.textContent =
      `Autor: ${tarefa.autor} · Filial: ${tarefa.empresa_origem}`;

    const destino = document.createElement('p');
    destino.textContent =
      `${tarefa.setor} · ${tarefa.assunto || 'Sem assunto'}`;

    const situacao = document.createElement('p');
    situacao.textContent =
      `${tarefa.prioridade} · ${tarefa.status_atribuicao} · ` +
      `Recebida em ${formatarData(tarefa.atribuida_em)}`;

    item.append(nome, origem, destino, situacao);
    lista.append(item);
  }

  conteudo.replaceChildren(titulo, lista);
}
