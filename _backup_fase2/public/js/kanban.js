function dataLocal(valor) {
  if (!valor) return null;

  // Datas PostgreSQL no formato YYYY-MM-DD: comparar sem conversão UTC.
  const data = String(valor).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(data) ? data : null;
}

function textoData(valor) {
  const data = dataLocal(valor);
  if (!data) return 'Sem vencimento';

  const [ano, mes, dia] = data.split('-');
  return `${dia}/${mes}/${ano}`;
}

function criarCartao(tarefa) {
  const cartao = document.createElement('article');
  cartao.className = 'cartao-tarefa';

  const titulo = document.createElement('h3');
  titulo.textContent = `#${tarefa.tarefa_id} — ${tarefa.titulo}`;

  const detalhes = document.createElement('p');
  detalhes.textContent =
    `${tarefa.setor} · ${tarefa.assunto || 'Sem assunto'} · ` +
    `Autor: ${tarefa.autor}`;

  const rodape = document.createElement('p');
  rodape.textContent =
    `${tarefa.prioridade} · ${tarefa.status_atribuicao} · ` +
    `Vencimento: ${textoData(tarefa.vencimento)}`;

  cartao.append(titulo, detalhes, rodape);
  return cartao;
}

export async function carregarKanban(conteudo, tarefas) {
  const titulo = document.createElement('h1');
  titulo.textContent = 'Atribuídas a mim';

  const quadro = document.createElement('div');
  quadro.className = 'quadro-kanban';

  const hoje = new Date();
  const hojeLocal =
    `${hoje.getFullYear()}-` +
    `${String(hoje.getMonth() + 1).padStart(2, '0')}-` +
    `${String(hoje.getDate()).padStart(2, '0')}`;

  const fimSemana = new Date(
    hoje.getFullYear(),
    hoje.getMonth(),
    hoje.getDate() + (7 - hoje.getDay())
  );
  const fimSemanaLocal =
    `${fimSemana.getFullYear()}-` +
    `${String(fimSemana.getMonth() + 1).padStart(2, '0')}-` +
    `${String(fimSemana.getDate()).padStart(2, '0')}`;

  const grupos = [
    ['Atrasadas', []],
    ['Hoje', []],
    ['Esta semana', []],
    ['Sem prazo / futuras', []],
    ['Concluídas', []]
  ];

  for (const tarefa of tarefas) {
    const vencimento = dataLocal(tarefa.vencimento);
    let indice;

    if (tarefa.status_atribuicao === 'CONCLUIDA') indice = 4;
    else if (vencimento && vencimento < hojeLocal) indice = 0;
    else if (vencimento === hojeLocal) indice = 1;
    else if (vencimento && vencimento <= fimSemanaLocal) indice = 2;
    else indice = 3;

    grupos[indice][1].push(tarefa);
  }

  for (const [nome, itens] of grupos) {
    const coluna = document.createElement('section');
    coluna.className = 'coluna-kanban';

    const cabecalho = document.createElement('h2');
    cabecalho.textContent = `${nome} (${itens.length})`;
    coluna.append(cabecalho);

    for (const tarefa of itens) {
      coluna.append(criarCartao(tarefa));
    }

    quadro.append(coluna);
  }

  conteudo.replaceChildren(titulo, quadro);
}
