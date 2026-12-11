// Tela 4 — Atribuídas a mim (quadro com arrastar e soltar).
//
// Colunas (a data de referência é o plano do responsável; sem plano, o vencimento):
//   Atrasadas       vencimento do criador já passou sem plano do responsável
//                   (ou o plano também passou); só sai daqui ao concluir
//   Hoje            para hoje (ou lembrete do checklist que chegou)
//   Amanhã          para amanhã
//   Esta semana     até domingo
//   Próximas        depois desta semana
//   Sem vencimento  sem plano e sem vencimento
//   Concluídas      finalizadas nos últimos 15 dias (a mais recente primeiro)
//
// Arrastar entre Hoje / Amanhã / Esta semana / Próximas muda só o planejamento de
// quem recebeu (planejado_para). O vencimento do criador não muda, e cada
// mudança fica no histórico da tarefa, com motivo obrigatório. Arrastar
// para Concluídas finaliza.

import { requisitar } from '/js/api.js';
import {
  elemento, toast, formatarDia, hojeLocal, fimDaSemana, somarDias,
  dataDoBanco, rotuloStatus
} from '/js/ui.js';
import { perguntarFinalizacao, perguntarReabertura, pedirTextoEData } from '/js/finalizar.js';

const COLUNAS = [
  { id: 'atrasadas', titulo: 'Atrasadas', classe: 'coluna-atrasada' },
  { id: 'hoje', titulo: 'Hoje', classe: 'coluna-hoje' },
  { id: 'amanha', titulo: 'Amanhã', classe: 'coluna-amanha' },
  { id: 'semana', titulo: 'Esta semana', classe: 'coluna-semana' },
  { id: 'proximas', titulo: 'Próximas', classe: 'coluna-proximas' },
  { id: 'sem_vencimento', titulo: 'Sem vencimento', classe: 'coluna-sem-vencimento' },
  { id: 'concluidas', titulo: 'Concluídas', classe: 'coluna-concluida', dica: 'Concluídas nos últimos 15 dias. As mais antigas ficam na Caixa de entrada › Concluídas.' }
];
const PLANEJAVEIS = ['hoje', 'amanha', 'semana', 'proximas'];

const ABERTA = new Set(['PENDENTE', 'EM_ANDAMENTO']);

let conteudoAtual = null;
let arrastando = null;

function colunaDa(tarefa, hoje, fimSemana) {
  // Tarefa modelo não vem mais no quadro (o servidor já tira); por garantia:
  if (tarefa.eh_modelo) return null;
  if (tarefa.status_atribuicao === 'CONCLUIDA') return 'concluidas';

  // Vencida: sem plano do responsável vai para Atrasadas. Se ele replanejou,
  // vale a data do plano (o cartão mostra "Venceu dd/mm"); se o plano também
  // já passou, volta para Atrasadas.
  const vencimento = dataDoBanco(tarefa.vencimento);
  const plano = dataDoBanco(tarefa.planejado_para);
  if (vencimento && vencimento < hoje && (!plano || plano < hoje)) return 'atrasadas';

  // Lembrete do checklist chegou (ou passou): a tarefa vem para "Hoje".
  const lembrete = dataDoBanco(tarefa.lembrete_checklist);
  if (lembrete && lembrete <= hoje) return 'hoje';

  const referencia = plano ?? vencimento;
  if (!referencia) return 'sem_vencimento';
  if (referencia <= hoje) return 'hoje';
  if (referencia === somarDias(hoje, 1)) return 'amanha';
  if (referencia <= fimSemana) return 'semana';
  return 'proximas';
}

// Para onde cada cartão pode ir.
function destinosPermitidos(tarefa, origem) {
  // Concluída pode voltar (reabrir) para uma coluna de planejamento.
  if (tarefa.eh_modelo) return [];
  if (tarefa.status_atribuicao === 'CONCLUIDA') return PLANEJAVEIS;
  if (!ABERTA.has(tarefa.status_atribuicao)) return [];
  if (origem === 'atrasadas') return ['concluidas'];
  // "Sem vencimento" = tirar o plano; só vale para tarefa sem vencimento.
  const semVenc = !tarefa.vencimento && tarefa.planejado_para ? ['sem_vencimento'] : [];
  return [...PLANEJAVEIS, ...semVenc, 'concluidas'].filter((c) => c !== origem);
}

// Mudar o plano exige motivo (vai para o histórico). Na reabertura o
// motivo da reabertura é reaproveitado.
async function mudarPlanejamento(tarefa, destino, motivoDado = null) {
  const hoje = hojeLocal();
  const fimSemana = fimDaSemana();
  const novaData = {
    hoje,
    amanha: somarDias(hoje, 1),
    semana: fimSemana,
    proximas: somarDias(fimSemana, 1),
    sem_vencimento: null
  }[destino];
  const titulo = COLUNAS.find((c) => c.id === destino).titulo;

  let motivo = motivoDado;
  if (!motivo) {
    const de = tarefa.planejado_para ? formatarDia(tarefa.planejado_para).slice(0, 5) : 'sem plano';
    const resposta = await pedirTextoEData({
      titulo: 'Mudar planejamento',
      dica: `#${tarefa.tarefa_id} — ${tarefa.titulo}\nDe ${de} para ${titulo}${novaData ? ` (${formatarDia(novaData).slice(0, 5)})` : ' (sem plano)'}.`,
      rotulo: 'Motivo da mudança',
      placeholder: 'Ex.: aguardando retorno do fornecedor',
      botao: 'Mudar plano'
    });
    if (!resposta) throw new Error('cancelado');
    motivo = resposta.texto;
  }

  await requisitar(
    `/api/tarefas/${tarefa.tarefa_id}/atribuicoes/${tarefa.atribuicao_id}/planejamento`,
    { method: 'PATCH', body: JSON.stringify({ planejado_para: novaData, motivo }) }
  );

  toast(`Movida para ${titulo}`, {
    detalhe: `#${tarefa.tarefa_id} — ${tarefa.titulo}`,
    duracao: 3000
  });
}

async function concluir(tarefa) {
  // Com outros responsáveis em aberto: só a minha parte ou para todos.
  const resposta = await perguntarFinalizacao({
    tarefa: `#${tarefa.tarefa_id} — ${tarefa.titulo}`,
    outros: Number(tarefa.outros_em_aberto) || 0
  });
  if (!resposta) throw new Error('cancelado');
  const { escopo, descricao } = resposta;

  // Uma atribuição precisa estar em andamento antes de ser concluída.
  const url = `/api/tarefas/${tarefa.tarefa_id}/atribuicoes/${tarefa.atribuicao_id}/status`;

  if (tarefa.status_atribuicao === 'PENDENTE') {
    await requisitar(url, { method: 'PATCH', body: JSON.stringify({ status: 'EM_ANDAMENTO' }) });
  }
  await requisitar(url, { method: 'PATCH', body: JSON.stringify({ status: 'CONCLUIDA', escopo, descricao }) });

  toast(escopo === 'TODOS' ? 'Tarefa finalizada para todos' : 'Tarefa finalizada', {
    tipo: 'sucesso',
    detalhe: `#${tarefa.tarefa_id} — ${tarefa.titulo}`,
    duracao: 3000
  });
}

// Tirar da coluna Concluídas: reabre a minha parte (pede o motivo) e já
// planeja para a coluna onde o cartão foi solto.
async function reabrir(tarefa, destino) {
  const motivo = await perguntarReabertura({ tarefa: `#${tarefa.tarefa_id} — ${tarefa.titulo}` });
  if (!motivo) throw new Error('cancelado');
  await requisitar(`/api/tarefas/${tarefa.tarefa_id}/atribuicoes/${tarefa.atribuicao_id}/status`, {
    method: 'PATCH', body: JSON.stringify({ status: 'EM_ANDAMENTO', motivo })
  });
  await mudarPlanejamento(tarefa, destino, motivo);
}

async function mover(tarefa, origem, destino) {
  if (!destinosPermitidos(tarefa, origem).includes(destino)) return;

  // Finalizar: a janela de finalização (descrição obrigatória) confirma.

  try {
    if (destino === 'concluidas') await concluir(tarefa);
    else if (origem === 'concluidas') await reabrir(tarefa, destino);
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
    urgente ? elemento('span', { classe: 'selo selo-urgente', texto: 'Urgente' }) : null,
    tarefa.eh_modelo ? elemento('span', { classe: 'selo selo-modelo', texto: 'Modelo' }) : null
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
    texto: [tarefa.setor, tarefa.autor].filter(Boolean).join(' · ')
  });

  const rodape = elemento('div', { classe: 'cartao-rodape' });
  const vencimento = dataDoBanco(tarefa.vencimento);

  rodape.append(elemento('span', {
    classe: `cartao-prazo${coluna === 'atrasadas' ? ' atrasada'
      : vencimento && vencimento < hojeLocal() && coluna !== 'concluidas' ? ' venceu' : ''}`,
    texto: !vencimento ? 'Sem vencimento'
      : vencimento === hojeLocal() ? 'Vence hoje'
      : vencimento < hojeLocal() && coluna !== 'concluidas' ? `Venceu em ${formatarDia(vencimento).slice(0, 5)}`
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

  if (tarefa.lembrete_checklist && coluna !== 'concluidas') {
    const dia = dataDoBanco(tarefa.lembrete_checklist);
    rodape.append(elemento('span', {
      classe: `cartao-lembrete${dia <= hojeLocal() ? ' chegou' : ''}`,
      texto: dia === hojeLocal() ? 'Lembrete hoje' : `Lembrete ${formatarDia(dia).slice(0, 5)}`,
      attrs: { title: 'Lembrete de um item do checklist' }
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
    elemento('h2', { texto: definicao.titulo, attrs: definicao.dica ? { title: definicao.dica } : {} }),
    // Modelos aparecem, mas não contam como pendentes.
    elemento('span', { classe: 'coluna-total', texto: String(itens.filter((t) => !t.eh_modelo).length) })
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
const FILTROS_VAZIOS = { texto: '', prioridade: '', status: '', autor: '', filial: '' };
const filtros = { ...FILTROS_VAZIOS };

function semAcento(texto) {
  return String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function passaNosFiltros(tarefa) {
  if (filtros.prioridade && tarefa.prioridade !== filtros.prioridade) return false;
  if (filtros.status && tarefa.status_atribuicao !== filtros.status) return false;
  if (filtros.autor && tarefa.autor !== filtros.autor) return false;
  if (filtros.filial && tarefa.empresa_origem !== filtros.filial) return false;

  const texto = filtros.texto.trim();
  if (texto) {
    const numero = texto.replace(/^#/, '');
    if (/^\d+$/.test(numero)) return String(tarefa.tarefa_id).startsWith(numero);
    const termo = semAcento(texto);
    return [tarefa.titulo, tarefa.setor, tarefa.autor, tarefa.empresa_origem]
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
  // Se a opção escolhida sumiu (tarefa concluída há mais de 15 dias), mantém visível.
  if (filtros[nome] && !opcoes.some(([valor]) => valor === filtros[nome])) {
    select.append(elemento('option', { texto: filtros[nome], attrs: { value: filtros[nome] } }));
  }
  select.value = filtros[nome];
  return elemento('label', { classe: 'filtro' }, elemento('span', { texto: rotulo }), select);
}

// Situação em botões (chips) em vez de menu: um clique filtra.
// São rádios de verdade (name="status"), então o FormData continua igual.
function chipsSituacao(tarefas) {
  const contar = (status) => tarefas.filter((t) => !t.eh_modelo && (!status || t.status_atribuicao === status)).length;
  const opcoes = [
    ['', 'Todas', 'todas'],
    ['PENDENTE', 'Não iniciada', 'pendente'],
    ['EM_ANDAMENTO', 'Em andamento', 'andamento'],
    ['CONCLUIDA', 'Concluída', 'concluida']
  ];
  return elemento('fieldset', { classe: 'filtro filtro-situacao' },
    elemento('legend', { texto: 'Situação' }),
    elemento('div', { classe: 'chips-situacao', attrs: { role: 'radiogroup', 'aria-label': 'Situação' } },
      ...opcoes.map(([valor, rotulo, classe]) => {
        const radio = elemento('input', { attrs: { type: 'radio', name: 'status', value: valor } });
        radio.checked = filtros.status === valor;
        const total = contar(valor);
        // data-dica: balão ao passar o mouse quando o espaço é pouco e o
        // botão mostra só o ponto e o número.
        return elemento('label', {
          classe: `chip-situacao chip-${classe}`,
          attrs: { 'data-dica': `${rotulo}: ${total} tarefa${total === 1 ? '' : 's'}` }
        },
          radio,
          elemento('span', { classe: 'chip-ponto', attrs: { 'aria-hidden': 'true' } }),
          elemento('span', { classe: 'chip-rotulo', texto: rotulo }),
          elemento('span', { classe: 'chip-total', texto: String(total) }));
      })));
}

function barraFiltros(tarefas, aoMudar) {
  const busca = elemento('input', {
    attrs: {
      type: 'search', name: 'texto', value: filtros.texto,
      placeholder: 'Título, autor ou #número', autocomplete: 'off'
    }
  });

  const limpar = elemento('button', {
    classe: 'botao-secundario botao-limpar-filtros',
    attrs: { type: 'button', title: 'Limpar filtros', 'data-dica': 'Limpar filtros' }
  },
  elemento('span', { classe: 'limpar-icone', texto: '✕', attrs: { 'aria-hidden': 'true' } }),
  elemento('span', { classe: 'limpar-texto', texto: 'Limpar filtros' }));

  const resultado = elemento('span', { classe: 'kanban-filtro-resultado', attrs: { 'aria-live': 'polite' } });

  const form = elemento('form', {
    classe: 'consulta-filtros kanban-filtros',
    attrs: { role: 'search', 'aria-label': 'Filtrar tarefas' }
  },
  elemento('label', { classe: 'filtro filtro-texto' }, elemento('span', { texto: 'Buscar' }), busca),
  campoSelect('prioridade', 'Prioridade', [['URGENTE', 'Urgente'], ['NORMAL', 'Normal']], 'Todas'),
  campoSelect('autor', 'Autor', opcoesDe(tarefas, 'autor').map((v) => [v, v]), 'Todos'),
  campoSelect('filial', 'Filial', opcoesDe(tarefas, 'empresa_origem').map((v) => [v, v]), 'Todas'),
  // Linha de baixo: Situação em botões e o "Limpar filtros".
  elemento('div', { classe: 'linha-situacao' },
    chipsSituacao(tarefas),
    elemento('div', { classe: 'filtro-acoes' }, limpar, resultado)));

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
    form.querySelectorAll('input:not([type=radio]), select').forEach((campo) => { campo.value = ''; });
    form.querySelector('input[name=status][value=""]').checked = true;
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
    const coluna = colunaDa(tarefa, hoje, fimSemana);
    if (coluna) grupos[coluna].push(tarefa);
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
    if (quadro) {
      const altura = quadro.style.getPropertyValue('--altura-quadro');
      if (altura) novo.style.setProperty('--altura-quadro', altura);
      quadro.replaceWith(novo);
    }
    quadro = novo;
  }

  desenharQuadro();
  conteudo.replaceChildren(cabecalho, barra, quadro);
  ajustarAltura();
}

// O quadro ocupa só a altura da tela; cada coluna rola por dentro.
function ajustarAltura() {
  const quadro = conteudoAtual?.querySelector('.quadro-kanban');
  if (!quadro) return;
  const topo = quadro.getBoundingClientRect().top + window.scrollY;
  const definir = (folga) => quadro.style.setProperty('--altura-quadro',
    `max(380px, calc(100dvh - ${Math.round(topo) + folga}px))`);
  definir(24);
  // Sobrou rolagem na página (margens/padding abaixo do quadro)? Desconta
  // o excesso, para a barra de rolagem da janela não aparecer à toa.
  const excesso = document.documentElement.scrollHeight - window.innerHeight;
  if (excesso > 0) definir(24 + excesso);
}
window.addEventListener('resize', () => {
  if (conteudoAtual?.isConnected) ajustarAltura();
});
