// Tela 4 — Atribuídas a mim (quadro com arrastar e soltar).
//
// Colunas:
//   Atrasadas   vencimento do criador já passou (só sai daqui ao concluir)
//   Hoje        planejado (ou vencimento) para hoje
//   Esta semana planejado até domingo
//   Próximas    depois desta semana ou sem data
//   Concluídas  finalizadas nos últimos 14 dias
//
// Arrastar entre Hoje / Esta semana / Próximas muda só o planejamento de
// quem recebeu (planejado_para). O vencimento do criador não muda, e cada
// mudança fica no histórico da tarefa. Arrastar para Concluídas finaliza.

import { requisitar } from '/js/api.js';
import {
  elemento, toast, formatarDia, hojeLocal, fimDaSemana, somarDias,
  dataDoBanco, rotuloStatus
} from '/js/ui.js';
import { perguntarFinalizacao } from '/js/finalizar.js';

const COLUNAS = [
  { id: 'atrasadas', titulo: 'Atrasadas', classe: 'coluna-atrasada' },
  { id: 'hoje', titulo: 'Hoje', classe: 'coluna-hoje' },
  { id: 'semana', titulo: 'Esta semana', classe: 'coluna-semana' },
  { id: 'proximas', titulo: 'Próximas', classe: 'coluna-proximas' },
  { id: 'concluidas', titulo: 'Concluídas', classe: 'coluna-concluida' }
];

const ABERTA = new Set(['PENDENTE', 'EM_ANDAMENTO']);

let conteudoAtual = null;
let arrastando = null;

function colunaDa(tarefa, hoje, fimSemana) {
  if (tarefa.status_atribuicao === 'CONCLUIDA') return 'concluidas';

  const vencimento = dataDoBanco(tarefa.vencimento);
  if (vencimento && vencimento < hoje) return 'atrasadas';

  const referencia = dataDoBanco(tarefa.planejado_para) ?? vencimento;
  if (!referencia) return 'proximas';
  if (referencia <= hoje) return 'hoje';
  if (referencia <= fimSemana) return 'semana';
  return 'proximas';
}

// Para onde cada cartão pode ir.
function destinosPermitidos(tarefa, origem) {
  if (!ABERTA.has(tarefa.status_atribuicao)) return [];
  if (origem === 'atrasadas') return ['concluidas'];
  return ['hoje', 'semana', 'proximas', 'concluidas'].filter((c) => c !== origem);
}

async function mudarPlanejamento(tarefa, destino) {
  const hoje = hojeLocal();
  const fimSemana = fimDaSemana();
  const novaData = {
    hoje,
    semana: fimSemana,
    proximas: somarDias(fimSemana, 1)
  }[destino];

  await requisitar(
    `/api/tarefas/${tarefa.tarefa_id}/atribuicoes/${tarefa.atribuicao_id}/planejamento`,
    { method: 'PATCH', body: JSON.stringify({ planejado_para: novaData }) }
  );

  const titulo = COLUNAS.find((c) => c.id === destino).titulo;
  toast(`Movida para ${titulo}`, {
    detalhe: `#${tarefa.tarefa_id} — ${tarefa.titulo}`,
    duracao: 3000
  });
}

async function concluir(tarefa) {
  // Com outros responsáveis em aberto: só a minha parte ou para todos.
  const escopo = Number(tarefa.outros_em_aberto) > 0
    ? await perguntarFinalizacao({
        tarefa: `#${tarefa.tarefa_id} — ${tarefa.titulo}`,
        outros: Number(tarefa.outros_em_aberto)
      })
    : 'MINHA';
  if (!escopo) throw new Error('cancelado');

  // Uma atribuição precisa estar em andamento antes de ser concluída.
  const url = `/api/tarefas/${tarefa.tarefa_id}/atribuicoes/${tarefa.atribuicao_id}/status`;

  if (tarefa.status_atribuicao === 'PENDENTE') {
    await requisitar(url, { method: 'PATCH', body: JSON.stringify({ status: 'EM_ANDAMENTO' }) });
  }
  await requisitar(url, { method: 'PATCH', body: JSON.stringify({ status: 'CONCLUIDA', escopo }) });

  toast(escopo === 'TODOS' ? 'Tarefa finalizada para todos' : 'Tarefa finalizada', {
    tipo: 'sucesso',
    detalhe: `#${tarefa.tarefa_id} — ${tarefa.titulo}`,
    duracao: 3000
  });
}

async function mover(tarefa, origem, destino) {
  if (!destinosPermitidos(tarefa, origem).includes(destino)) return;

  // Com outros responsáveis em aberto, a janela de "minha parte / todos"
  // já pede a confirmação; senão, confirma aqui.
  if (destino === 'concluidas' && !(Number(tarefa.outros_em_aberto) > 0) &&
      !confirm(`Finalizar a tarefa #${tarefa.tarefa_id}?\nUma atribuição concluída não pode ser reaberta.`)) {
    await recarregar();
    return;
  }

  try {
    if (destino === 'concluidas') await concluir(tarefa);
    else await mudarPlanejamento(tarefa, destino);
  } catch (erro) {
    if (erro.message !== 'cancelado') {
      toast('Não foi possível mover a tarefa', { tipo: 'erro', detalhe: erro.message });
    }
  } finally {
    await recarregar();
  }
}

function criarCartao(tarefa, coluna) {
  const urgente = tarefa.prioridade === 'URGENTE';
  const destinos = destinosPermitidos(tarefa, coluna);

  const cartao = elemento('article', {
    classe: `cartao-tarefa${urgente ? ' urgente' : ''}`,
    attrs: {
      tabindex: '0',
      draggable: destinos.length ? 'true' : null,
      'aria-label': `Tarefa ${tarefa.tarefa_id}: ${tarefa.titulo}`
    }
  });

  // Topo: número, urgência e menu "Mover para" (alternativa ao arrastar).
  const topo = elemento('div', { classe: 'cartao-topo' },
    elemento('span', { classe: 'cartao-numero', texto: `#${tarefa.tarefa_id}` }),
    urgente ? elemento('span', { classe: 'selo selo-urgente', texto: 'Urgente' }) : null
  );

  if (destinos.length) {
    const menu = elemento('select', {
      classe: 'cartao-mover',
      attrs: { 'aria-label': `Mover tarefa ${tarefa.tarefa_id} para` }
    }, elemento('option', { texto: 'Mover…', attrs: { value: '' } }),
    ...destinos.map((id) => elemento('option', {
      texto: COLUNAS.find((c) => c.id === id).titulo,
      attrs: { value: id }
    })));

    menu.addEventListener('click', (evento) => evento.stopPropagation());
    menu.addEventListener('keydown', (evento) => evento.stopPropagation());
    menu.addEventListener('change', () => {
      if (menu.value) mover(tarefa, coluna, menu.value);
    });
    topo.append(menu);
  }

  const titulo = elemento('h3', { texto: tarefa.titulo });

  const meta = elemento('p', {
    classe: 'cartao-meta',
    texto: [tarefa.assunto, tarefa.autor].filter(Boolean).join(' · ')
  });

  const rodape = elemento('div', { classe: 'cartao-rodape' });
  const vencimento = dataDoBanco(tarefa.vencimento);

  rodape.append(elemento('span', {
    classe: `cartao-prazo${coluna === 'atrasadas' ? ' atrasada' : ''}`,
    texto: !vencimento ? 'Sem vencimento'
      : vencimento === hojeLocal() ? 'Vence hoje'
      : `Vence ${formatarDia(vencimento).slice(0, 5)}`,
    attrs: { title: 'Vencimento definido por quem criou' }
  }));

  if (tarefa.planejado_para && coluna !== 'concluidas') {
    rodape.append(elemento('span', {
      classe: 'cartao-plano',
      texto: `Plano ${formatarDia(tarefa.planejado_para).slice(0, 5)}`,
      attrs: { title: 'Seu planejamento' }
    }));
  }

  if (Number(tarefa.checklist_total)) {
    rodape.append(elemento('span', {
      classe: 'cartao-checklist',
      texto: `✓ ${tarefa.checklist_feitos}/${tarefa.checklist_total}`,
      attrs: { title: 'Itens do checklist concluídos' }
    }));
  }

  if (tarefa.status_atribuicao === 'EM_ANDAMENTO') {
    rodape.append(elemento('span', {
      classe: 'cartao-status',
      texto: rotuloStatus('EM_ANDAMENTO')
    }));
  }

  cartao.append(topo, titulo, meta, rodape);

  async function abrir() {
    const { abrirDetalheTarefa } = await import('/js/detalhe-tarefa.js');
    await abrirDetalheTarefa(tarefa.tarefa_id, { aoFechar: recarregar });
  }

  cartao.addEventListener('click', abrir);
  cartao.addEventListener('keydown', (evento) => {
    if (evento.key === 'Enter') { evento.preventDefault(); abrir(); }
  });

  cartao.addEventListener('dragstart', (evento) => {
    evento.dataTransfer.effectAllowed = 'move';
    evento.dataTransfer.setData('text/plain', String(tarefa.atribuicao_id));
    cartao.classList.add('arrastando');
    document.querySelectorAll('.coluna-kanban').forEach((col) => {
      col.classList.toggle('pode-soltar', destinos.includes(col.dataset.coluna));
    });
    arrastando = { tarefa, coluna };
  });

  cartao.addEventListener('dragend', () => {
    cartao.classList.remove('arrastando');
    document.querySelectorAll('.coluna-kanban').forEach((col) => {
      col.classList.remove('pode-soltar', 'sobre');
    });
    arrastando = null;
  });

  return cartao;
}

function criarColuna(definicao, itens) {
  const coluna = elemento('section', {
    classe: `coluna-kanban ${definicao.classe}`,
    attrs: { 'data-coluna': definicao.id, 'aria-label': definicao.titulo }
  });

  coluna.append(elemento('header', { classe: 'coluna-topo' },
    elemento('h2', { texto: definicao.titulo }),
    elemento('span', { classe: 'coluna-total', texto: String(itens.length) })
  ));

  const lista = elemento('div', { classe: 'coluna-lista' });

  if (!itens.length) {
    lista.append(elemento('p', { classe: 'coluna-vazia', texto: 'Nada por aqui' }));
  }

  lista.append(...itens.map((tarefa) => criarCartao(tarefa, definicao.id)));
  coluna.append(lista);

  coluna.addEventListener('dragover', (evento) => {
    if (!arrastando ||
        !destinosPermitidos(arrastando.tarefa, arrastando.coluna).includes(definicao.id)) return;
    evento.preventDefault();
    evento.dataTransfer.dropEffect = 'move';
    coluna.classList.add('sobre');
  });

  coluna.addEventListener('dragleave', (evento) => {
    if (!coluna.contains(evento.relatedTarget)) coluna.classList.remove('sobre');
  });

  coluna.addEventListener('drop', (evento) => {
    evento.preventDefault();
    coluna.classList.remove('sobre');
    if (arrastando) mover(arrastando.tarefa, arrastando.coluna, definicao.id);
  });

  return coluna;
}

async function recarregar() {
  if (!conteudoAtual?.isConnected || !conteudoAtual.querySelector('.quadro-kanban')) return;
  await carregarKanban(conteudoAtual);
}

// ---------- Filtros ----------
// Filtram na própria tela (as tarefas já vieram todas) e ficam guardados
// enquanto a página estiver aberta, mesmo trocando de aba.
const FILTROS_VAZIOS = { texto: '', prioridade: '', status: '', autor: '', assunto: '', filial: '' };
const filtros = { ...FILTROS_VAZIOS };

function semAcento(texto) {
  return String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function passaNosFiltros(tarefa) {
  if (filtros.prioridade && tarefa.prioridade !== filtros.prioridade) return false;
  if (filtros.status && tarefa.status_atribuicao !== filtros.status) return false;
  if (filtros.autor && tarefa.autor !== filtros.autor) return false;
  if (filtros.assunto && (tarefa.assunto ?? '') !== filtros.assunto) return false;
  if (filtros.filial && tarefa.empresa_origem !== filtros.filial) return false;

  const texto = filtros.texto.trim();
  if (texto) {
    const numero = texto.replace(/^#/, '');
    if (/^\d+$/.test(numero)) return String(tarefa.tarefa_id).startsWith(numero);
    const termo = semAcento(texto);
    return [tarefa.titulo, tarefa.assunto, tarefa.autor, tarefa.empresa_origem]
      .some((campo) => semAcento(campo).includes(termo));
  }
  return true;
}

function opcoesDe(tarefas, campo) {
  return [...new Set(tarefas.map((t) => t[campo]).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

function campoSelect(nome, rotulo, opcoes, textoTodos) {
  const select = elemento('select', { attrs: { name: nome, 'aria-label': rotulo } },
    elemento('option', { texto: textoTodos, attrs: { value: '' } }),
    ...opcoes.map(([valor, texto]) => elemento('option', { texto, attrs: { value: valor } })));
  // Se a opção escolhida sumiu (tarefa concluída há mais de 14 dias), mantém visível.
  if (filtros[nome] && !opcoes.some(([valor]) => valor === filtros[nome])) {
    select.append(elemento('option', { texto: filtros[nome], attrs: { value: filtros[nome] } }));
  }
  select.value = filtros[nome];
  return elemento('label', { classe: 'filtro' }, elemento('span', { texto: rotulo }), select);
}

function barraFiltros(tarefas, aoMudar) {
  const busca = elemento('input', {
    attrs: {
      type: 'search', name: 'texto', value: filtros.texto,
      placeholder: 'Título, assunto, autor ou #número', autocomplete: 'off'
    }
  });

  const limpar = elemento('button', {
    classe: 'botao-secundario',
    texto: 'Limpar filtros',
    attrs: { type: 'button' }
  });

  const resultado = elemento('span', { classe: 'kanban-filtro-resultado', attrs: { 'aria-live': 'polite' } });

  const form = elemento('form', {
    classe: 'consulta-filtros kanban-filtros',
    attrs: { role: 'search', 'aria-label': 'Filtrar tarefas' }
  },
  elemento('label', { classe: 'filtro filtro-texto' }, elemento('span', { texto: 'Buscar' }), busca),
  campoSelect('prioridade', 'Prioridade', [['URGENTE', 'Urgente'], ['NORMAL', 'Normal']], 'Todas'),
  campoSelect('status', 'Situação', [
    ['PENDENTE', 'Não iniciada'], ['EM_ANDAMENTO', 'Em andamento'], ['CONCLUIDA', 'Concluída']
  ], 'Todas'),
  campoSelect('autor', 'Autor', opcoesDe(tarefas, 'autor').map((v) => [v, v]), 'Todos'),
  campoSelect('assunto', 'Assunto', opcoesDe(tarefas, 'assunto').map((v) => [v, v]), 'Todos'),
  campoSelect('filial', 'Filial', opcoesDe(tarefas, 'empresa_origem').map((v) => [v, v]), 'Todas'),
  elemento('div', { classe: 'filtro-acoes' }, limpar, resultado));

  function aplicar() {
    for (const [chave, valor] of new FormData(form)) filtros[chave] = String(valor);
    limpar.disabled = Object.values(filtros).every((valor) => !valor.trim());
    aoMudar();
  }

  form.addEventListener('submit', (evento) => evento.preventDefault());
  form.addEventListener('change', aplicar);
  busca.addEventListener('input', aplicar);
  limpar.addEventListener('click', () => {
    Object.assign(filtros, FILTROS_VAZIOS);
    form.querySelectorAll('input, select').forEach((campo) => { campo.value = ''; });
    aplicar();
    busca.focus();
  });

  limpar.disabled = Object.values(filtros).every((valor) => !valor.trim());
  form.resultado = resultado;
  return form;
}

function montarQuadro(tarefas) {
  const hoje = hojeLocal();
  const fimSemana = fimDaSemana();
  const grupos = Object.fromEntries(COLUNAS.map((c) => [c.id, []]));

  for (const tarefa of tarefas) {
    grupos[colunaDa(tarefa, hoje, fimSemana)].push(tarefa);
  }

  return elemento('div', { classe: 'quadro-kanban' },
    ...COLUNAS.map((definicao) => criarColuna(definicao, grupos[definicao.id]))
  );
}

export async function carregarKanban(conteudo, tarefas) {
  conteudoAtual = conteudo;

  if (!tarefas) {
    tarefas = (await requisitar('/api/tarefas/minhas')).tarefas;
  }

  const cabecalho = elemento('header', { classe: 'tela-cabecalho' },
    elemento('div', {},
      elemento('h1', { texto: 'Atribuídas a mim' }),
      elemento('p', {
        texto: 'Arraste os cartões para planejar seu dia. O vencimento de quem criou não muda.'
      })
    )
  );

  let quadro = null;
  const barra = barraFiltros(tarefas, desenharQuadro);

  function desenharQuadro() {
    const visiveis = tarefas.filter(passaNosFiltros);
    const filtrando = visiveis.length !== tarefas.length;
    barra.resultado.textContent = filtrando
      ? `${visiveis.length} de ${tarefas.length} tarefas`
      : '';
    const novo = montarQuadro(visiveis);
    novo.classList.toggle('filtrado', filtrando);
    if (quadro) quadro.replaceWith(novo);
    quadro = novo;
  }

  desenharQuadro();
  conteudo.replaceChildren(cabecalho, barra, quadro);
}
