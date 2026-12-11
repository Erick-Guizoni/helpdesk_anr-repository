// Tela 7 — Detalhe da tarefa.
// Abre em qualquer aba: abrirDetalheTarefa(id, { aoFechar }).
//
// Coluna principal: descrição e as abas Conversa (respostas + caixa de resposta)
// e Histórico (o que aconteceu na tarefa).
// Coluna lateral:   responsáveis (iniciar, finalizar, encaminhar), checklist, anexos.

import { requisitar } from '/js/api.js';
import {
  elemento, toast, formatarDia, formatarDataHora, situacaoPrazo,
  seloStatus, seloUrgente, formatarTamanho
} from '/js/ui.js';
import { atualizarContadores, aoAtualizar } from '/js/eventos.js';
import { ativarMencoes, textoComMencoes } from '/js/mencoes.js';
import { botaoEmojis, comEmojis } from '/js/emojis.js';
import { perguntarFinalizacao, perguntarReabertura, perguntarRemocao, pedirTextoEData } from '/js/finalizar.js';
import { camposRecorrencia } from '/js/recorrencia-campos.js';
import { barraFormatacao, comFormatacao } from '/js/formatacao.js';

const LIMITE_ANEXO = 25 * 1024 * 1024;

// Como cada evento do histórico aparece na conversa: "<autor> <frase>".
// Botão ⋯ com um menu pequeno de ações menos usadas.
function menuMaisAcoes(itens) {
  const caixa = elemento('div', { classe: 'menu-mais' });
  const botao = elemento('button', {
    classe: 'botao-mais', texto: '⋯',
    attrs: { type: 'button', title: 'Mais ações', 'aria-label': 'Mais ações', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }
  });
  const lista = elemento('div', { classe: 'menu-mais-lista', attrs: { role: 'menu', hidden: true } },
    ...itens.map((item) => {
      const opcao = elemento('button', {
        classe: `menu-mais-item ${item.classe ?? ''}`, texto: item.texto,
        attrs: { type: 'button', role: 'menuitem', title: item.dica ?? '' }
      });
      opcao.addEventListener('click', () => { fechar(); item.acao(); });
      return opcao;
    }));
  function abrir() {
    lista.hidden = false;
    botao.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', fora, true);
    lista.querySelector('button')?.focus();
  }
  function fechar() {
    lista.hidden = true;
    botao.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', fora, true);
  }
  function fora(evento) { if (!caixa.contains(evento.target)) fechar(); }
  botao.addEventListener('click', () => (lista.hidden ? abrir() : fechar()));
  lista.addEventListener('keydown', (evento) => {
    if (evento.key === 'Escape') { evento.preventDefault(); evento.stopPropagation(); fechar(); botao.focus(); }
  });
  caixa.append(botao, lista);
  return caixa;
}

function fraseDoEvento({ acao, detalhes }) {
  const minuscula = (texto) => texto.charAt(0).toLowerCase() + texto.slice(1);

  switch (acao) {
    case 'CRIADA': return 'criou a tarefa';
    case 'ATRIBUICAO_ABERTA': return 'abriu a tarefa';
    case 'ATRIBUICAO_INICIADA': return 'iniciou o atendimento';
    case 'ATRIBUICAO_CONCLUIDA':
      return /para todos/i.test(detalhes ?? '') ? minuscula(detalhes).replace(/\.$/, '') : 'finalizou sua parte';
    case 'ALERTA_GESTOR': return 'avisou o gestor: 2 minutos sem solução';
    case 'PRAZO_URGENTE_EXCEDIDO': return 'marcou o prazo de 5 minutos como excedido';
    case 'PLANEJAMENTO_ALTERADO': {
      const datas = /mudou de (.+) para (.+)\.$/.exec(detalhes ?? '');
      return datas ? `replanejou de ${datas[1]} para ${datas[2]}` : 'replanejou';
    }
    default:
      // Checklist, encaminhamento e anexo já trazem a frase pronta no detalhe.
      return detalhes ? minuscula(detalhes) : acao.toLowerCase();
  }
}

function textoDescricao(html) {
  // O backend guarda a descrição escapada, com <br> nas quebras.
  // Um <textarea> converte as entidades de volta em texto sem criar elementos.
  const conversor = document.createElement('textarea');
  conversor.innerHTML = String(html || '').replace(/<br\s*\/?>/gi, '\n');
  return conversor.value.trim();
}

// Troca as marcas [imagem: nome] (prints colados na criação) pela imagem anexada.
function descricaoComImagens(texto, arquivos) {
  const imagens = new Map();
  for (const a of arquivos) if (String(a.mime).startsWith('image/')) imagens.set(a.nome_original, a);
  const partes = [];
  let ultimo = 0;
  for (const achado of texto.matchAll(/\[imagem: ([^\]\n]{1,200})\]/g)) {
    const anexo = imagens.get(achado[1].trim());
    if (!anexo) continue;
    if (achado.index > ultimo) partes.push(texto.slice(ultimo, achado.index));
    partes.push(elemento('a', {
      classe: 'descricao-imagem',
      attrs: { href: `/api/anexos/${anexo.codigo}`, target: '_blank', rel: 'noopener', title: 'Abrir em tamanho real' }
    }, elemento('img', { attrs: { src: `/api/anexos/${anexo.codigo}`, alt: anexo.nome_original, loading: 'lazy' } })));
    ultimo = achado.index + achado[0].length;
    if (texto[ultimo] === '\n') ultimo++;
  }
  if (ultimo < texto.length) partes.push(texto.slice(ultimo));
  return partes;
}

function campoMeta(rotulo, valor, classe = '') {
  return elemento('div', { classe: `detalhe-meta-item ${classe}`.trim() },
    elemento('span', { texto: rotulo }),
    elemento('strong', { texto: valor ?? '—' }));
}

function painel(titulo, ...filhos) {
  return elemento('section', { classe: 'detalhe-painel' },
    elemento('h3', { texto: titulo }), ...filhos);
}

// ---------------------------------------------------------------------------
// Encaminhar: pequeno diálogo para escolher o novo responsável (qualquer
// colaborador ativo; o servidor confere tudo de novo).
// ---------------------------------------------------------------------------
async function pessoasAtivas() {
  const { pessoas } = await requisitar('/api/tarefas/pessoas');
  return pessoas;
}

async function abrirEncaminhar({ tarefaId, destino, pessoa, aoConcluir }) {
  const pessoas = (await pessoasAtivas()).filter((p) => Number(p.id) !== Number(pessoa.usuario_id));
  const elegiveis = new Map(pessoas.map((p) => [Number(p.id), p.nome]));

  // Lista agrupada por setor (o do destino primeiro).
  const porSetor = new Map();
  for (const p of pessoas) {
    if (!porSetor.has(p.setor)) porSetor.set(p.setor, []);
    porSetor.get(p.setor).push(p);
  }
  const setores = [...porSetor.keys()].sort((a, b) =>
    (a === destino.setor ? -1 : b === destino.setor ? 1 : a.localeCompare(b, 'pt-BR')));

  const dialog = elemento('dialog', { classe: 'modal-pequeno' });
  const select = elemento('select', { attrs: { required: true } },
    elemento('option', { texto: 'Selecione…', attrs: { value: '' } }),
    ...setores.map((setor) => elemento('optgroup', { attrs: { label: setor } },
      ...porSetor.get(setor).map((p) => elemento('option', { texto: p.nome, attrs: { value: p.id } })))));
  const motivo = elemento('textarea', {
    attrs: { maxlength: '500', rows: '3', placeholder: 'Opcional: por que está encaminhando?' }
  });
  const erro = elemento('p', { classe: 'detalhe-erro', attrs: { role: 'alert' } });
  const cancelar = elemento('button', { classe: 'botao-secundario', texto: 'Cancelar', attrs: { type: 'button' } });
  const confirmar = elemento('button', { classe: 'botao-acao', texto: 'Encaminhar', attrs: { type: 'submit' } });

  const form = elemento('form', {},
    elemento('h2', { texto: 'Encaminhar atribuição' }),
    elemento('p', {
      classe: 'modal-dica',
      texto: `De ${pessoa.nome} · ${destino.setor}`
    }),
    elemento('label', {}, elemento('span', { texto: 'Novo responsável' }), select),
    elemento('label', {}, elemento('span', { texto: 'Motivo' }), motivo),
    erro,
    elemento('div', { classe: 'modal-acoes' }, cancelar, confirmar));

  if (!elegiveis.size) {
    select.disabled = true;
    confirmar.disabled = true;
    erro.textContent = 'Não há outro colaborador ativo para encaminhar.';
  }

  dialog.append(form);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove());
  cancelar.addEventListener('click', () => dialog.close());

  form.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    confirmar.disabled = true;
    erro.textContent = '';
    try {
      await requisitar(`/api/tarefas/${tarefaId}/encaminhar`, {
        method: 'POST',
        body: JSON.stringify({
          atribuicao_id: pessoa.atribuicao_id,
          usuario_id: Number(select.value),
          motivo: motivo.value.trim()
        })
      });
      dialog.close();
      toast('Tarefa encaminhada', { tipo: 'sucesso', detalhe: `Para ${elegiveis.get(Number(select.value))}` });
      aoConcluir();
    } catch (falha) {
      erro.textContent = falha.message;
      confirmar.disabled = false;
    }
  });

  dialog.showModal();
  select.focus();
}

// ---------------------------------------------------------------------------
// Atribuir pessoas: inclui colaboradores de qualquer setor sem tirar ninguém.
// Usa o mesmo seletor de colaboradores do Criar tarefa.
// ---------------------------------------------------------------------------
async function abrirAtribuir({ tarefa, ocupados, aoConcluir }) {
  const { criarSeletorPessoas } = await import('/js/seletor-pessoas.js');
  // Quem já está com a tarefa em aberto não aparece na lista.
  const livres = (await pessoasAtivas()).filter((p) => !ocupados?.has?.(Number(p.id)));

  const dialog = elemento('dialog', { classe: 'modal-pequeno modal-atribuir' });
  const seletor = criarSeletorPessoas(livres, { rotulo: 'Colaboradores' });
  const erro = elemento('p', { classe: 'detalhe-erro', attrs: { role: 'alert' } });
  const cancelar = elemento('button', { classe: 'botao-secundario', texto: 'Cancelar', attrs: { type: 'button' } });
  const confirmar = elemento('button', { classe: 'botao-acao', texto: 'Atribuir', attrs: { type: 'submit' } });

  const form = elemento('form', {},
    elemento('h2', { texto: 'Atribuir pessoas' }),
    elemento('p', {
      classe: 'modal-dica',
      texto: `#${tarefa.id} — ${tarefa.titulo}. Quem já está na tarefa continua; as pessoas escolhidas entram junto.`
    }),
    seletor.elemento, erro,
    elemento('div', { classe: 'modal-acoes' }, cancelar, confirmar));

  dialog.append(form);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove());
  cancelar.addEventListener('click', () => dialog.close());

  form.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    erro.textContent = '';
    const ids = seletor.escolhidos();
    if (!ids.length) {
      erro.textContent = 'Escolha pelo menos um colaborador.';
      seletor.focar();
      return;
    }
    confirmar.disabled = true;
    try {
      const { nomes } = await requisitar(`/api/tarefas/${tarefa.id}/atribuir`, {
        method: 'POST', body: JSON.stringify({ usuario_ids: ids })
      });
      dialog.close();
      toast('Pessoas atribuídas', { tipo: 'sucesso', detalhe: nomes });
      aoConcluir();
    } catch (falha) {
      erro.textContent = falha.message;
      confirmar.disabled = false;
    }
  });

  dialog.showModal();
  seletor.focar();
}

// ---------------------------------------------------------------------------
// Editar a descrição (só quem criou): troca o texto por um campo. Prints
// colados (Ctrl+V) já sobem como anexo da tarefa e entram como [imagem: ...].
// ---------------------------------------------------------------------------
function editarDescricao({ tarefa, texto, arquivos, conteudo, aoCancelar, aoSalvar }) {
  const campo = elemento('textarea', {
    classe: 'descricao-edicao',
    attrs: { rows: '8', maxlength: '20000', 'aria-label': 'Descrição da tarefa',
      placeholder: 'Descreva o que precisa ser feito. Prints podem ser colados aqui (Ctrl+V).' }
  });
  campo.value = texto;
  const aviso = elemento('p', { classe: 'modal-dica',
    texto: 'Quem está com a tarefa em aberto recebe um aviso de que a descrição mudou.' });
  const salvar = elemento('button', { classe: 'botao-acao', texto: 'Salvar descrição', attrs: { type: 'submit' } });
  const cancelar = elemento('button', { classe: 'botao-secundario', texto: 'Cancelar', attrs: { type: 'button' } });
  const form = elemento('form', { classe: 'form-descricao' },
    barraFormatacao(campo),
    elemento('div', { classe: 'campo-com-emoji' }, campo, botaoEmojis(campo)), aviso,
    elemento('div', { classe: 'modal-acoes' }, cancelar, salvar));

  // Próximo número livre para print-N (não repete nomes de anexos da tarefa).
  let prints = Math.max(0, ...arquivos
    .map((a) => Number(/^print-(\d+)\./.exec(a.nome_original)?.[1] ?? 0)));
  let enviando = 0;

  campo.addEventListener('paste', async (evento) => {
    const imagens = [...(evento.clipboardData?.items ?? [])]
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile()).filter(Boolean);
    if (!imagens.length) return;
    evento.preventDefault();

    for (const imagem of imagens) {
      if (imagem.size > 25 * 1024 * 1024) {
        toast('Imagem grande demais', { tipo: 'erro', detalhe: 'A imagem colada passa de 25 MB.' });
        continue;
      }
      const extensao = (imagem.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
      const nome = `print-${++prints}.${extensao}`;
      const marca = `[imagem: ${nome}]`;
      const inicio = campo.selectionStart;
      const antes = campo.value.slice(0, inicio);
      campo.setRangeText((antes && !antes.endsWith('\n') ? '\n' : '') + marca + '\n',
        inicio, campo.selectionEnd, 'end');

      enviando++; salvar.disabled = true; salvar.textContent = 'Enviando imagem…';
      try {
        await requisitar(`/api/tarefas/${tarefa.id}/anexos`, {
          method: 'POST',
          body: imagem,
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Nome-Arquivo': encodeURIComponent(nome),
            'X-Tipo-Arquivo': imagem.type
          }
        });
      } catch (erro) {
        campo.value = campo.value.split(marca + '\n').join('').split(marca).join('');
        toast('Imagem não enviada', { tipo: 'erro', detalhe: erro.message });
      } finally {
        if (--enviando === 0) { salvar.disabled = false; salvar.textContent = 'Salvar descrição'; }
      }
    }
  });

  cancelar.addEventListener('click', () => { form.replaceWith(conteudo); aoCancelar(); });

  form.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    if (enviando) return;
    salvar.disabled = true;
    try {
      const { alterado } = await requisitar(`/api/tarefas/${tarefa.id}/descricao`, {
        method: 'PATCH',
        body: JSON.stringify({ descricao: campo.value, descricao_anterior_html: tarefa.descricao_html ?? '' })
      });
      if (alterado) toast('Descrição alterada', { tipo: 'sucesso', detalhe: `#${tarefa.id}` });
      aoSalvar();
    } catch (erro) {
      toast('Descrição não alterada', { tipo: 'erro', detalhe: erro.message });
      salvar.disabled = false;
    }
  });

  conteudo.replaceWith(form);
  campo.focus();
}

// ---------------------------------------------------------------------------
// Editar o título (só quem criou): troca o h2 por um campo no lugar.
// ---------------------------------------------------------------------------
function editarTitulo({ tarefa, titulo, aoSalvar }) {
  const entrada = elemento('input', {
    classe: 'titulo-edicao',
    attrs: { value: tarefa.titulo, maxlength: '180', 'aria-label': 'Título da tarefa' }
  });
  const salvar = elemento('button', { classe: 'botao-acao', texto: 'Salvar', attrs: { type: 'submit' } });
  const cancelar = elemento('button', { classe: 'botao-secundario', texto: 'Cancelar', attrs: { type: 'button' } });
  const form = elemento('form', { classe: 'form-titulo' },
    elemento('span', { classe: 'titulo-numero', texto: `#${tarefa.id}` }), entrada, salvar, cancelar);

  const desfazer = () => { form.replaceWith(titulo); };
  cancelar.addEventListener('click', desfazer);
  entrada.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); desfazer(); } });

  form.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    const novo = entrada.value.replace(/\s+/g, ' ').trim();
    if (!novo) return entrada.focus();
    if (novo === tarefa.titulo) return desfazer();
    salvar.disabled = true;
    try {
      await requisitar(`/api/tarefas/${tarefa.id}/titulo`, {
        method: 'PATCH', body: JSON.stringify({ titulo: novo, titulo_anterior: tarefa.titulo })
      });
      form.replaceWith(titulo);
      toast('Título alterado', { tipo: 'sucesso', detalhe: novo });
      aoSalvar();
    } catch (falha) {
      toast('Título não alterado', { tipo: 'erro', detalhe: falha.message });
      salvar.disabled = false;
    }
  });

  titulo.replaceWith(form);
  entrada.focus();
  entrada.select();
}

// ---------------------------------------------------------------------------
// Editar recorrência (ou tornar a tarefa recorrente). r = regra atual ou null.
// ---------------------------------------------------------------------------
function editarRecorrencia(tarefaId, r, aoMudar) {
  const dialog = elemento('dialog', { classe: 'modal-pequeno modal-recorrencia' });
  const campos = camposRecorrencia({ comNaoRepetir: false, inicial: r });
  const erro = elemento('p', { classe: 'detalhe-erro', attrs: { role: 'alert' } });
  const cancelar = elemento('button', { classe: 'botao-secundario', texto: 'Cancelar', attrs: { type: 'button' } });
  const salvar = elemento('button', { classe: 'botao-acao', texto: r ? 'Salvar recorrência' : 'Tornar recorrente', attrs: { type: 'submit' } });
  cancelar.addEventListener('click', () => dialog.close());

  const dica = r
    ? (r.ativa
      ? 'A nova regra vale a partir da próxima data. As tarefas já criadas não mudam.'
      : 'A recorrência está parada. Ao salvar, ela volta a criar as próximas tarefas.')
    : 'Esta tarefa vira a base da série: título, descrição, responsáveis e checklist são copiados nas próximas.';

  const form = elemento('form', {},
    elemento('h2', { texto: r ? 'Editar recorrência' : 'Tornar recorrente' }),
    elemento('p', { classe: 'modal-dica', texto: dica }),
    campos.elemento, erro,
    elemento('div', { classe: 'modal-acoes' }, cancelar, salvar));

  form.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    erro.textContent = '';
    let regra;
    try { regra = campos.valor(); } catch (falha) { erro.textContent = falha.message; return; }
    salvar.disabled = true;
    try {
      const { mensagem } = await requisitar(`/api/tarefas/${tarefaId}/recorrencia`, {
        method: 'PUT', body: JSON.stringify({ recorrencia: regra })
      });
      toast(mensagem, { tipo: 'sucesso', detalhe: `#${tarefaId}` });
      dialog.close();
      await aoMudar();
    } catch (falha) {
      erro.textContent = falha.message;
      salvar.disabled = false;
    }
  });

  dialog.append(form);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove());
  dialog.showModal();
  campos.frequencia.focus();
}

// ---------------------------------------------------------------------------
// Faixa "Tarefa recorrente" no topo do detalhe
// ---------------------------------------------------------------------------
function faixaRecorrencia(r, tarefaId, aoMudar) {
  const unidade = {
    DIARIA: ['dia', 'dias'], SEMANAL: ['semana', 'semanas'],
    MENSAL: ['mês', 'meses'], ANUAL: ['ano', 'anos']
  }[r.frequencia];
  const regra = r.intervalo === 1
    ? { DIARIA: 'Todo dia', SEMANAL: 'Toda semana', MENSAL: 'Todo mês', ANUAL: 'Todo ano' }[r.frequencia]
    : `A cada ${r.intervalo} ${unidade[1]}`;

  const dias = Array.isArray(r.dias_semana) && r.dias_semana.length && r.dias_semana.length < 7
    ? r.dias_semana.map(Number)
    : null;
  const regraDias = dias
    ? (dias.join() === '1,2,3,4,5' ? 'Dias úteis (seg a sex)'
      : `Nos dias: ${dias.map((d) => ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'][d]).join(', ')}`)
    : null;
  const partes = [regraDias ?? regra];
  if (r.modo === 'AO_CONCLUIR') partes.push('a próxima sai quando esta for concluída');
  else if (r.ativa) partes.push(`próxima em ${formatarDia(r.proxima_ocorrencia)}`);
  if (r.max_ocorrencias) partes.push(`${r.ocorrencias_criadas} de ${r.max_ocorrencias}`);
  if (r.termina_em) partes.push(`até ${formatarDia(r.termina_em)}`);

  const faixa = elemento('div', { classe: 'detalhe-recorrencia' },
    elemento('strong', { texto: r.ativa ? 'Tarefa recorrente' : 'Recorrência encerrada' }),
    elemento('span', { texto: partes.join(' · ') }));

  if (r.pode_editar) {
    const editar = elemento('button', {
      classe: 'link-acao', texto: r.ativa ? '✎ Editar recorrência' : '↻ Retomar / editar',
      attrs: { type: 'button' }
    });
    editar.addEventListener('click', () => editarRecorrencia(tarefaId, r, aoMudar));
    faixa.append(editar);
  }

  if (r.pode_parar) {
    const parar = elemento('button', { classe: 'link-acao', texto: 'Parar recorrência', attrs: { type: 'button' } });
    parar.addEventListener('click', async () => {
      if (!confirm('Parar esta recorrência? As tarefas já criadas continuam; só não serão criadas novas.')) return;
      parar.disabled = true;
      try {
        await requisitar(`/api/tarefas/${tarefaId}/recorrencia`, {
          method: 'PATCH', body: JSON.stringify({ ativa: false })
        });
        toast('Recorrência encerrada', { tipo: 'sucesso' });
        await aoMudar();
      } catch (erro) {
        parar.disabled = false;
        toast('Não foi possível parar', { tipo: 'erro', detalhe: erro.message });
      }
    });
    faixa.append(parar);
  }

  return faixa;
}

// ---------------------------------------------------------------------------
// Detalhe
// ---------------------------------------------------------------------------
export async function abrirDetalheTarefa(id, { aoFechar } = {}) {
  if (document.querySelector('#modal-detalhe-tarefa')) return;

  const dialog = elemento('dialog', {
    classe: 'modal-detalhe-tarefa',
    attrs: { id: 'modal-detalhe-tarefa', 'aria-labelledby': 'detalhe-tarefa-titulo' }
  });

  const titulo = elemento('h2', { texto: `Tarefa #${id}`, attrs: { id: 'detalhe-tarefa-titulo' } });
  const selosTopo = elemento('div', { classe: 'detalhe-selos' });
  const acoesTopo = elemento('div', { classe: 'detalhe-acoes-topo' });
  const fechar = elemento('button', {
    classe: 'detalhe-fechar', texto: '×',
    attrs: { type: 'button', 'aria-label': 'Fechar detalhes da tarefa' }
  });

  const lapis = elemento('button', {
    classe: 'botao-lapis', texto: '✎',
    attrs: { type: 'button', hidden: true, title: 'Editar título', 'aria-label': 'Editar título' }
  });
  const linhaTitulo = elemento('div', { classe: 'detalhe-linha-titulo' }, titulo, lapis);

  const topo = elemento('header', { classe: 'detalhe-topo' },
    elemento('div', { classe: 'detalhe-cabecalho' },
      selosTopo, linhaTitulo),
    acoesTopo, fechar);

  const corpo = elemento('div', {
    classe: 'detalhe-corpo',
    attrs: { 'aria-live': 'polite' }
  }, elemento('p', { classe: 'vazio', texto: 'Carregando tarefa...' }));

  dialog.append(topo, corpo);
  document.body.append(dialog);

  let houveMudanca = false;
  let pararDeOuvir = null;

  fechar.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (evento) => {
    if (evento.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => {
    pararDeOuvir?.();
    dialog.remove();
    if (houveMudanca) atualizarContadores();
    aoFechar?.();
  });

  dialog.showModal();

  // Quem pode ser mencionado com @ (carregado uma vez por abertura).
  let mencionaveis = { pessoas: [], eu: null };

  async function carregar({ primeiraVez = false } = {}) {
    try {
      const [dados, pessoas] = await Promise.all([
        requisitar(`/api/tarefas/${encodeURIComponent(id)}`),
        primeiraVez
          ? requisitar(`/api/tarefas/${encodeURIComponent(id)}/mencionaveis`).catch(() => null)
          : null
      ]);
      if (pessoas) mencionaveis = pessoas;
      if (!dialog.isConnected) return;
      desenhar(dados);

      // Marca como lida e, em tarefa minha, registra a abertura
      // (é o início do relógio de 5 minutos nas urgentes).
      if (primeiraVez) {
        requisitar(`/api/tarefas/${encodeURIComponent(id)}/abrir`, { method: 'POST' })
          .then((r) => { if (r.abertas?.length) houveMudanca = true; })
          .catch((erro) => console.error(erro));
      }
    } catch (erro) {
      if (dialog.isConnected) {
        corpo.replaceChildren(elemento('p', {
          classe: 'vazio', texto: erro.message || 'Não foi possível carregar a tarefa.'
        }));
      }
    }
  }

  // Recarrega mantendo o que a pessoa está digitando na resposta.
  async function recarregar() {
    houveMudanca = true;
    const rascunho = dialog.querySelector('.detalhe-resposta textarea')?.value ?? '';
    const rolagem = dialog.querySelector('.aba-conversa-area:not([hidden]) .detalhe-conversa')?.scrollTop;
    await carregar();
    const campo = dialog.querySelector('.detalhe-resposta textarea');
    if (campo) campo.value = rascunho;
    const conversa = dialog.querySelector('.aba-conversa-area:not([hidden]) .detalhe-conversa');
    if (conversa && rolagem != null) conversa.scrollTop = rolagem;
  }

  // Outra pessoa respondeu ou mexeu nesta tarefa enquanto está aberta.
  pararDeOuvir = aoAtualizar((evento, dados) => {
    if (Number(dados?.tarefa_id) === Number(id)) recarregar();
  });

  let ultimoDado = null;
  let abaConversa = 'conversa';   // aba aberta (Conversa/Histórico), mantida ao recarregar

  function desenhar(dados) {
    ultimoDado = dados;
    const { tarefa, destinos, checklist, historico, mensagens, arquivos, permissoes, recorrencia,
      pessoas_tarefa: pessoasTarefa = [], pedido_prazo: pedidoPrazo = null } = dados;

    // Tamanho da janela conforme o conteúdo: tarefa com muita coisa
    // (checklists, conversa longa, várias pessoas) abre mais larga.
    const pessoas = destinos.reduce((n, d) => n + (d.responsaveis?.length ?? 0), 0);
    const quantidade = checklist.length + mensagens.length + historico.length / 3 + pessoas +
      (String(tarefa.descricao_html ?? '').length > 600 ? 6 : 0);
    dialog.classList.toggle('detalhe-amplo', quantidade > 14);
    const podeParticipar = permissoes?.pode_participar;

    // ---------- Topo ----------
    titulo.textContent = `#${tarefa.id} — ${tarefa.titulo}`;
    lapis.hidden = !permissoes?.pode_editar_titulo;
    lapis.onclick = () => {
      if (!titulo.isConnected) return;
      lapis.hidden = true;
      editarTitulo({ tarefa, titulo, aoSalvar: recarregar });
      // Ao cancelar, o título volta e o lápis reaparece.
      new MutationObserver((_, obs) => {
        if (titulo.isConnected) { lapis.hidden = !permissoes?.pode_editar_titulo; obs.disconnect(); }
      }).observe(linhaTitulo, { childList: true });
    };
    const ehModelo = permissoes?.eh_modelo === true;
    dialog.classList.toggle('detalhe-modelo', ehModelo);
    selosTopo.replaceChildren(
      ...(tarefa.prioridade === 'URGENTE' ? [seloUrgente()] : []),
      ehModelo && tarefa.status !== 'CANCELADA'
        ? elemento('span', { classe: 'selo selo-modelo', texto: 'Tarefa modelo' })
        : seloStatus(tarefa.status));

    // Ação principal: iniciar ou finalizar a MINHA atribuição em aberto.
    acoesTopo.replaceChildren();
    // Tarefa modelo não tem atendimento (nem iniciar, nem finalizar).
    const minhas = ehModelo ? [] : destinos.flatMap((d) => d.responsaveis)
      .filter((p) => p.minha_atribuicao && ['PENDENTE', 'EM_ANDAMENTO'].includes(p.status));

    if (minhas.length) {
      const minha = minhas[0];
      const iniciar = minha.status === 'PENDENTE';
      const botao = elemento('button', {
        classe: iniciar ? 'botao-acao' : 'botao-acao botao-finalizar',
        texto: iniciar ? 'Iniciar atendimento' : 'Finalizar',
        attrs: { type: 'button' }
      });
      botao.addEventListener('click', async () => {
        // Com outros responsáveis em aberto: só a minha parte ou para todos.
        let escopo = 'MINHA';
        let descricao = '';
        if (!iniciar) {
          const outros = destinos.flatMap((d) => d.responsaveis)
            .filter((p) => p.atribuicao_id !== minha.atribuicao_id && ['PENDENTE', 'EM_ANDAMENTO'].includes(p.status));
          const resposta = await perguntarFinalizacao({
            tarefa: `#${tarefa.id} — ${tarefa.titulo}`,
            outros: outros.length,
            nomes: [...new Set(outros.map((p) => p.nome))]
          });
          if (!resposta) return;
          ({ escopo, descricao } = resposta);
        }
        botao.disabled = true;
        try {
          await requisitar(
            `/api/tarefas/${tarefa.id}/atribuicoes/${minha.atribuicao_id}/status`,
            { method: 'PATCH', body: JSON.stringify(iniciar ? { status: 'EM_ANDAMENTO' } : { status: 'CONCLUIDA', escopo, descricao }) });
          if (!iniciar) {
            toast(escopo === 'TODOS' ? 'Tarefa finalizada para todos' : 'Sua parte foi finalizada',
              { tipo: 'sucesso', detalhe: `#${tarefa.id}` });
          }
          await recarregar();
        } catch (erro) {
          toast('Não foi possível atualizar', { tipo: 'erro', detalhe: erro.message });
          botao.disabled = false;
        }
      });
      acoesTopo.append(botao);
    } else {
      // Já concluí a minha parte: dá para reabrir se surgir informação nova.
      const concluida = destinos.flatMap((d) => d.responsaveis)
        .find((p) => p.minha_atribuicao && p.status === 'CONCLUIDA');
      if (concluida && tarefa.status !== 'CANCELADA' && !ehModelo) {
        const reabrir = elemento('button', {
          classe: 'botao-secundario botao-reabrir',
          texto: 'Reabrir',
          attrs: { type: 'button', title: 'Voltar a sua parte para "Em andamento" para refazer' }
        });
        reabrir.addEventListener('click', async () => {
          const motivo = await perguntarReabertura({ tarefa: `#${tarefa.id} — ${tarefa.titulo}` });
          if (!motivo) return;
          reabrir.disabled = true;
          try {
            await requisitar(
              `/api/tarefas/${tarefa.id}/atribuicoes/${concluida.atribuicao_id}/status`,
              { method: 'PATCH', body: JSON.stringify({ status: 'EM_ANDAMENTO', motivo }) });
            toast('Tarefa reaberta', { tipo: 'sucesso', detalhe: `#${tarefa.id} voltou para "Em andamento".` });
            await recarregar();
          } catch (erro) {
            toast('Não foi possível reabrir', { tipo: 'erro', detalhe: erro.message });
            reabrir.disabled = false;
          }
        });
        acoesTopo.append(reabrir);
      }
    }

    // Copiar: abre "Criar tarefa" já preenchido com esta tarefa.
    // Na tarefa modelo, é o botão principal: "Usar este modelo".
    const copiar = elemento('button', {
      classe: ehModelo ? 'botao-acao botao-copiar botao-usar-modelo' : 'botao-secundario botao-copiar',
      texto: ehModelo ? 'Usar este modelo' : 'Copiar tarefa',
      attrs: { type: 'button', title: ehModelo ? 'Criar uma tarefa de verdade a partir deste modelo' : 'Criar uma nova tarefa a partir desta' }
    });
    copiar.addEventListener('click', async () => {
      const dadosAtuais = ultimoDado;
      dialog.close();
      const { abrirCriarTarefa } = await import('/js/criar-tarefa.js');
      abrirCriarTarefa({ copiarDe: dadosAtuais });
    });
    if (ehModelo) acoesTopo.append(copiar);
    else acoesTopo.prepend(copiar);

    // Transformar ESTA tarefa em modelo (ou voltar a ser tarefa normal).
    // Quem criou ou o admin. Como modelo, sai o vencimento e o plano.
    if (permissoes?.pode_mudar_modelo) {
      const mudarModelo = elemento('button', {
        classe: 'botao-secundario botao-mudar-modelo',
        texto: ehModelo ? 'Voltar a ser tarefa normal' : 'Transformar em modelo',
        attrs: {
          type: 'button',
          title: ehModelo ? 'Deixa de ser modelo e volta a contar como tarefa pendente'
            : 'Esta tarefa vira um modelo (processo salvo para reutilizar)'
        }
      });
      mudarModelo.addEventListener('click', async () => {
        const confirmar = await pedirTextoEData({
          titulo: ehModelo ? 'Voltar a ser tarefa normal' : 'Transformar em tarefa modelo',
          dica: ehModelo
            ? `#${tarefa.id} — ${tarefa.titulo}. Ela volta a ser uma tarefa comum e a contar como pendente para os responsáveis.`
            : `#${tarefa.id} — ${tarefa.titulo}. Ela continua na tela de quem criou e dos responsáveis, mas deixa de contar como pendente, perde o vencimento e o plano e não tem mais atendimento (iniciar/concluir). Fica também em Caixa de entrada › Modelos.`,
          rotulo: 'Observação', obrigatorio: false,
          botao: ehModelo ? 'Voltar a ser normal' : 'Transformar em modelo'
        });
        if (!confirmar) return;
        mudarModelo.disabled = true;
        try {
          const { mensagem } = await requisitar(`/api/tarefas/${tarefa.id}/modelo`, {
            method: 'PATCH', body: JSON.stringify({ modelo: !ehModelo })
          });
          toast(mensagem, { tipo: 'sucesso', detalhe: `#${tarefa.id}` });
          await recarregar();
        } catch (erro) {
          toast('Não foi possível mudar', { tipo: 'erro', detalhe: erro.message });
          mudarModelo.disabled = false;
        }
      });
      acoesTopo.prepend(mudarModelo);
    }

    // Tornar recorrente: quem criou a tarefa, se ela ainda não faz parte de uma série.
    if (!recorrencia && permissoes?.pode_tornar_recorrente) {
      const repetir = elemento('button', {
        classe: 'botao-secundario botao-repetir', texto: '↻ Tornar recorrente',
        attrs: { type: 'button', title: 'Repetir esta tarefa todo dia, semana, mês...' }
      });
      repetir.addEventListener('click', () => editarRecorrencia(tarefa.id, null, recarregar));
      acoesTopo.prepend(repetir);
    }

    // Cancelar: quem criou, enquanto ninguém iniciou o atendimento.
    if (permissoes?.pode_cancelar) {
      const cancelarTarefa = elemento('button', {
        classe: 'botao-secundario botao-cancelar-tarefa', texto: ehModelo ? 'Excluir modelo' : 'Cancelar tarefa',
        attrs: { type: 'button', title: ehModelo ? 'Tirar este modelo da lista de modelos' : 'Ninguém iniciou o atendimento: dá para cancelar' }
      });
      cancelarTarefa.addEventListener('click', async () => {
        const resposta = await pedirTextoEData({
          titulo: ehModelo ? 'Excluir modelo' : 'Cancelar tarefa',
          dica: ehModelo
            ? `#${tarefa.id} — ${tarefa.titulo}. O modelo sai da lista "Modelos" (as tarefas criadas a partir dele não mudam).`
            : `#${tarefa.id} — ${tarefa.titulo}. Os responsáveis são avisados e a tarefa sai do quadro deles.`,
          rotulo: 'Motivo', obrigatorio: false, botao: ehModelo ? 'Excluir modelo' : 'Cancelar tarefa', perigo: true,
          placeholder: 'Opcional. Ex.: abri em duplicidade.'
        });
        if (!resposta) return;
        cancelarTarefa.disabled = true;
        try {
          await requisitar(`/api/tarefas/${tarefa.id}/cancelar`, {
            method: 'POST', body: JSON.stringify({ motivo: resposta.texto })
          });
          toast('Tarefa cancelada', { tipo: 'sucesso', detalhe: `#${tarefa.id} — ${tarefa.titulo}` });
          await recarregar();
        } catch (erro) {
          toast('Não foi possível cancelar', { tipo: 'erro', detalhe: erro.message });
          cancelarTarefa.disabled = false;
        }
      });
      acoesTopo.prepend(cancelarTarefa);
    }

    // Menu ⋯ (ações menos usadas, discretas): "Tornar urgente" — quando
    // surge uma urgência numa tarefa já criada. Quem criou ou o admin.
    if (permissoes?.pode_tornar_urgente) {
      acoesTopo.append(menuMaisAcoes([{
        texto: 'Tornar urgente',
        classe: 'perigo',
        dica: 'Surgiu uma urgência: a tarefa passa a ser urgente',
        acao: async () => {
          const resposta = await pedirTextoEData({
            titulo: 'Tornar tarefa urgente',
            dica: `#${tarefa.id} — ${tarefa.titulo}. Os responsáveis recebem o alerta de urgente agora e têm até 5 minutos para resolver depois de abrir; se ninguém abrir em 2 minutos, o gestor é avisado.${tarefa.vencimento ? ` O vencimento ${formatarDia(tarefa.vencimento)} é retirado (urgente não tem vencimento).` : ''}`,
            rotulo: 'Motivo da urgência', obrigatorio: false,
            placeholder: 'Opcional. Ex.: cliente aguardando na linha.',
            botao: 'Tornar urgente', perigo: true
          });
          if (!resposta) return;
          try {
            const { mensagem } = await requisitar(`/api/tarefas/${tarefa.id}/urgente`, {
              method: 'POST', body: JSON.stringify({ motivo: resposta.texto })
            });
            toast(mensagem, { tipo: 'sucesso', detalhe: `#${tarefa.id} — ${tarefa.titulo}` });
            await recarregar();
          } catch (erro) {
            toast('Não foi possível tornar urgente', { tipo: 'erro', detalhe: erro.message });
          }
        }
      }]));
    }

    // ---------- Dados ----------
    const prazo = situacaoPrazo(tarefa.vencimento);
    const aberta = !['CONCLUIDA', 'CANCELADA'].includes(tarefa.status);

    const meta = elemento('div', { classe: 'detalhe-meta' },
      campoMeta('Autor', tarefa.autor),
      campoMeta('Filial', tarefa.empresa_origem),
      campoMeta('Criada em', formatarDataHora(tarefa.criado_em)),
      campoMeta('Data inicial', tarefa.data_inicio ? formatarDia(tarefa.data_inicio) : '—'),
      campoVencimento());

    // Vencimento: o emitente altera direto; o responsável pede ("Solicitar").
    function campoVencimento() {
      const item = campoMeta('Vencimento', tarefa.vencimento ? formatarDia(tarefa.vencimento) : 'Sem vencimento',
        aberta && prazo === 'atrasada' ? 'atrasada' : '');
      const dataMin = tarefa.data_inicio ?? null;
      if (permissoes?.pode_alterar_vencimento) {
        const botao = elemento('button', {
          classe: 'botao-mini-prazo', texto: '✎',
          attrs: { type: 'button', title: 'Colocar, trocar ou tirar o vencimento', 'aria-label': 'Alterar vencimento' }
        });
        botao.addEventListener('click', async () => {
          const resposta = await pedirTextoEData({
            titulo: 'Alterar vencimento',
            dica: 'A mudança fica no histórico e os responsáveis são avisados.',
            rotulo: 'Motivo', placeholder: 'Ex.: esqueci de colocar o prazo na criação.',
            comData: { rotulo: 'Novo vencimento', valor: tarefa.vencimento ?? '', min: dataMin,
              permitirVazio: true, rotuloVazio: 'Tirar o vencimento' }
          });
          if (!resposta) return;
          try {
            await requisitar(`/api/tarefas/${tarefa.id}/vencimento`, {
              method: 'PATCH', body: JSON.stringify({ vencimento: resposta.data, descricao: resposta.texto })
            });
            toast('Vencimento alterado', { tipo: 'sucesso', detalhe: resposta.data ? formatarDia(resposta.data) : 'Sem vencimento' });
            await recarregar();
          } catch (erro) {
            toast('Vencimento não alterado', { tipo: 'erro', detalhe: erro.message });
          }
        });
        item.append(botao);
      } else if (permissoes?.pode_solicitar_prazo) {
        const botao = elemento('button', {
          classe: 'botao-mini-prazo botao-solicitar', texto: 'Solicitar',
          attrs: { type: 'button', title: 'Pedir a quem criou um novo vencimento' }
        });
        botao.addEventListener('click', async () => {
          const resposta = await pedirTextoEData({
            titulo: 'Solicitar novo prazo',
            dica: 'O pedido vai para quem criou a tarefa e só vale depois que ele aceitar.',
            rotulo: 'Motivo', placeholder: 'Ex.: dependo do retorno do fornecedor, previsto para dia 10.',
            botao: 'Enviar pedido',
            comData: { rotulo: 'Novo vencimento', valor: tarefa.vencimento ?? '', min: dataMin,
              permitirVazio: true, rotuloVazio: 'Pedir para tirar o vencimento' }
          });
          if (!resposta) return;
          try {
            await requisitar(`/api/tarefas/${tarefa.id}/solicitacoes-prazo`, {
              method: 'POST', body: JSON.stringify({ novo_vencimento: resposta.data, motivo: resposta.texto })
            });
            toast('Pedido enviado', { tipo: 'sucesso', detalhe: 'Aguardando quem criou a tarefa aceitar.' });
            await recarregar();
          } catch (erro) {
            toast('Pedido não enviado', { tipo: 'erro', detalhe: erro.message });
          }
        });
        item.append(botao);
      }
      return item;
    }

    // Pedido de prazo pendente: o emitente aceita ou recusa aqui.
    let faixaPedido = null;
    if (pedidoPrazo) {
      const deParaPrazo = `${pedidoPrazo.vencimento_atual ? formatarDia(pedidoPrazo.vencimento_atual) : 'sem vencimento'} → ` +
        `${pedidoPrazo.novo_vencimento ? formatarDia(pedidoPrazo.novo_vencimento) : 'sem vencimento'}`;
      faixaPedido = elemento('div', { classe: 'faixa-pedido-prazo' },
        elemento('div', {},
          elemento('strong', { texto: `${pedidoPrazo.solicitante} pediu novo prazo: ${deParaPrazo}` }),
          elemento('span', { texto: `Motivo: ${pedidoPrazo.motivo}` })));
      if (permissoes?.pode_responder_prazo) {
        const responder = (aceitar) => async () => {
          const resposta = await pedirTextoEData({
            titulo: aceitar ? 'Aceitar novo prazo' : 'Recusar pedido de prazo',
            dica: `${pedidoPrazo.solicitante}: ${deParaPrazo}.`,
            rotulo: 'Comentário', obrigatorio: false, botao: aceitar ? 'Aceitar' : 'Recusar', perigo: !aceitar,
            placeholder: 'Opcional.'
          });
          if (!resposta) return;
          try {
            await requisitar(`/api/tarefas/${tarefa.id}/solicitacoes-prazo/${pedidoPrazo.id}`, {
              method: 'PATCH', body: JSON.stringify({ aceitar, resposta: resposta.texto })
            });
            toast(aceitar ? 'Novo prazo aceito' : 'Pedido recusado', { tipo: 'sucesso', detalhe: deParaPrazo });
            await recarregar();
          } catch (erro) {
            toast('Não foi possível responder', { tipo: 'erro', detalhe: erro.message });
          }
        };
        const aceitarBotao = elemento('button', { classe: 'botao-acao', texto: 'Aceitar', attrs: { type: 'button' } });
        const recusarBotao = elemento('button', { classe: 'botao-secundario', texto: 'Recusar', attrs: { type: 'button' } });
        aceitarBotao.addEventListener('click', responder(true));
        recusarBotao.addEventListener('click', responder(false));
        faixaPedido.append(elemento('div', { classe: 'faixa-pedido-acoes' }, recusarBotao, aceitarBotao));
      } else {
        faixaPedido.append(elemento('small', { texto: 'Aguardando quem criou a tarefa.' }));
      }
    }

    // ---------- Descrição ----------
    const textoDesc = textoDescricao(tarefa.descricao_html);
    const conteudoDescricao = textoDesc
      ? elemento('div', { classe: 'detalhe-texto' },
        ...comFormatacao(descricaoComImagens(textoDesc, arquivos), comEmojis))
      : elemento('p', { classe: 'detalhe-texto vazio-inline', texto: 'Sem descrição.' });
    const descricao = painel('Descrição', conteudoDescricao);
    if (permissoes?.pode_editar_descricao) {
      const editar = elemento('button', {
        classe: 'link-acao link-editar-descricao', texto: '✎ Editar',
        attrs: { type: 'button', title: 'Corrigir ou completar a descrição' }
      });
      editar.addEventListener('click', () => {
        editar.hidden = true;
        editarDescricao({
          tarefa, texto: textoDesc, arquivos, conteudo: conteudoDescricao,
          aoCancelar: () => { editar.hidden = false; },
          aoSalvar: recarregar
        });
      });
      descricao.querySelector('h3').append(editar);
    }

    // ---------- Abas Conversa (respostas) e Histórico (eventos) ----------
    const porTempo = (a, b) => new Date(a.criado_em) - new Date(b.criado_em);
    const conversa = elemento('ol', { classe: 'detalhe-conversa', attrs: { id: `conversa-${id}` } },
      ...[...mensagens].sort(porTempo).map((item) =>
        elemento('li', { classe: 'conversa-mensagem' },
            elemento('div', { classe: 'conversa-autor' },
              elemento('strong', { texto: item.autor }),
              elemento('time', { texto: formatarDataHora(item.criado_em) })),
            elemento('p', {}, ...comEmojis(textoComMencoes(
              item.texto,
              [...mencionaveis.pessoas.map((p) => p.nome), mencionaveis.eu?.nome],
              mencionaveis.eu?.nome).flatMap((parte) =>
                typeof parte === 'string' ? descricaoComImagens(parte, arquivos) : [parte]))))));
    if (!mensagens.length) {
      conversa.append(elemento('li', { classe: 'vazio-inline conversa-vazia', texto: 'Nenhuma resposta ainda.' }));
    }

    const listaHistorico = elemento('ol', { classe: 'detalhe-conversa detalhe-historico', attrs: { id: `historico-${id}` } },
      ...[...historico].sort(porTempo).map((item) =>
        elemento('li', { classe: `conversa-evento evento-${item.acao.toLowerCase()}` },
          elemento('span', { classe: 'evento-ponto', attrs: { 'aria-hidden': 'true' } }),
          elemento('p', {},
            elemento('strong', { texto: item.autor ?? 'Sistema' }),
            ` ${fraseDoEvento(item)}`,
            elemento('time', { texto: formatarDataHora(item.criado_em) })))));
    if (!historico.length) {
      listaHistorico.append(elemento('li', { classe: 'vazio-inline', texto: 'Nada no histórico ainda.' }));
    }

    const caixaResposta = elemento('textarea', {
      attrs: {
        rows: '3', maxlength: '5000', 'aria-label': 'Resposta',
        placeholder: 'Escreva uma resposta… Use @ para mencionar alguém (@TODOS avisa todos da tarefa). Prints podem ser colados (Ctrl+V).'
      }
    });
    const enviar = elemento('button', { classe: 'botao-acao', texto: 'Responder', attrs: { type: 'submit' } });
    const campoResposta = elemento('div', { classe: 'resposta-campo campo-com-emoji' }, caixaResposta, botaoEmojis(caixaResposta));
    const formResposta = elemento('form', { classe: 'detalhe-resposta' }, campoResposta, enviar);
    const mencoes = ativarMencoes(caixaResposta, mencionaveis.pessoas, { todos: mencionaveis.todos ?? 0 });

    // Print colado (Ctrl+V) na resposta: sobe na hora, fica só na conversa
    // (não entra na lista de anexos) e aparece dentro da mensagem.
    let enviandoPrint = 0;
    caixaResposta.addEventListener('paste', async (evento) => {
      const imagens = [...(evento.clipboardData?.items ?? [])]
        .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
        .map((item) => item.getAsFile()).filter(Boolean);
      if (!imagens.length) return;
      evento.preventDefault();
      for (const imagem of imagens) {
        if (imagem.size > 25 * 1024 * 1024) {
          toast('Imagem grande demais', { tipo: 'erro', detalhe: 'A imagem colada passa de 25 MB.' });
          continue;
        }
        const extensao = (imagem.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
        const nome = `print-resposta-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}.${extensao}`;
        const marca = `[imagem: ${nome}]`;
        const inicio = caixaResposta.selectionStart;
        const antes = caixaResposta.value.slice(0, inicio);
        caixaResposta.setRangeText((antes && !antes.endsWith('\n') ? '\n' : '') + marca + '\n',
          inicio, caixaResposta.selectionEnd, 'end');
        enviandoPrint++; enviar.disabled = true; enviar.textContent = 'Enviando imagem…';
        try {
          await requisitar(`/api/tarefas/${tarefa.id}/anexos`, {
            method: 'POST',
            body: imagem,
            headers: {
              'Content-Type': 'application/octet-stream',
              'X-Nome-Arquivo': encodeURIComponent(nome),
              'X-Tipo-Arquivo': imagem.type,
              'X-Imagem-Inline': '1'
            }
          });
        } catch (erro) {
          caixaResposta.value = caixaResposta.value.split(marca + '\n').join('').split(marca).join('');
          toast('Imagem não enviada', { tipo: 'erro', detalhe: erro.message });
        } finally {
          if (--enviandoPrint === 0) { enviar.disabled = false; enviar.textContent = 'Responder'; }
        }
      }
    });

    formResposta.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      const texto = caixaResposta.value.trim();
      if (!texto) return caixaResposta.focus();
      if (enviandoPrint) return;
      enviar.disabled = true;
      try {
        const { mencionados } = await requisitar(`/api/tarefas/${tarefa.id}/mensagens`, {
          method: 'POST', body: JSON.stringify({ texto, mencoes: mencoes.mencionados() })
        });
        caixaResposta.value = '';
        mencoes.limpar();
        if (mencionados?.length) {
          const nomes = mencionaveis.pessoas
            .filter((p) => mencionados.includes(p.id)).map((p) => p.nome);
          toast('Menção enviada', { tipo: 'sucesso', detalhe: `Avisado: ${nomes.join(', ')}`, duracao: 3500 });
        }
        await recarregar();
        const lista = dialog.querySelector('.aba-conversa-area:not([hidden]) .detalhe-conversa');
        if (lista) lista.scrollTop = lista.scrollHeight;
      } catch (erro) {
        toast('Resposta não enviada', { tipo: 'erro', detalhe: erro.message });
        enviar.disabled = false;
      }
    });

    // Ctrl+Enter envia.
    caixaResposta.addEventListener('keydown', (evento) => {
      if (evento.key === 'Enter' && (evento.ctrlKey || evento.metaKey)) formResposta.requestSubmit();
    });

    const areaConversa = elemento('div', { classe: 'aba-conversa-area', attrs: { role: 'tabpanel', 'aria-labelledby': `aba-conversa-${id}` } },
      conversa, podeParticipar ? formResposta : null);
    const areaHistorico = elemento('div', { classe: 'aba-conversa-area', attrs: { role: 'tabpanel', 'aria-labelledby': `aba-historico-${id}` } },
      listaHistorico);
    const botaoAba = (chave, rotulo, total) => elemento('button', {
      classe: 'aba-conversa',
      attrs: { type: 'button', role: 'tab', id: `aba-${chave}-${id}`, 'data-aba': chave }
    }, rotulo, elemento('span', { classe: 'aba-conversa-total', texto: String(total) }));
    const abas = elemento('div', { classe: 'abas-conversa', attrs: { role: 'tablist', 'aria-label': 'Conversa e histórico' } },
      botaoAba('conversa', 'Conversa', mensagens.length),
      botaoAba('historico', 'Histórico', historico.length));
    function mostrarAba(chave, rolar = true) {
      abaConversa = chave;
      for (const botao of abas.children) {
        const ativa = botao.dataset.aba === chave;
        botao.classList.toggle('ativa', ativa);
        botao.setAttribute('aria-selected', String(ativa));
        botao.tabIndex = ativa ? 0 : -1;
      }
      areaConversa.hidden = chave !== 'conversa';
      areaHistorico.hidden = chave !== 'historico';
      const lista = chave === 'conversa' ? conversa : listaHistorico;
      if (rolar) lista.scrollTop = lista.scrollHeight;
    }
    abas.addEventListener('click', (evento) => {
      const botao = evento.target.closest('[data-aba]');
      if (botao) mostrarAba(botao.dataset.aba);
    });
    // Setas trocam de aba (padrão de abas acessíveis).
    abas.addEventListener('keydown', (evento) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(evento.key)) return;
      const proxima = abaConversa === 'conversa' ? 'historico' : 'conversa';
      mostrarAba(proxima);
      abas.querySelector(`[data-aba="${proxima}"]`).focus();
    });
    mostrarAba(abaConversa, false);

    const secaoConversa = elemento('section', { classe: 'detalhe-painel detalhe-painel-conversa' },
      abas, areaConversa, areaHistorico);

    // ---------- Responsáveis ----------
    // Não oferece "Remover" se a pessoa for a única que restou na tarefa.
    const ativos = destinos.flatMap((d) => d.responsaveis)
      .filter((p) => ['PENDENTE', 'EM_ANDAMENTO', 'CONCLUIDA'].includes(p.status)).length;
    const secaoResponsaveis = painel('Responsáveis',
      ...destinos.map((destino) => elemento('div', { classe: 'detalhe-destino' },
        elemento('p', { classe: 'destino-titulo', texto: destino.setor }),
        elemento('ul', {},
          ...destino.responsaveis.map((pessoa) => {
            const linha = elemento('li', {
              classe: ['ENCAMINHADA', 'CANCELADA'].includes(pessoa.status) ? 'inativo' : ''
            },
            elemento('span', { classe: 'pessoa-nome', texto: pessoa.minha_atribuicao ? `${pessoa.nome} (você)` : pessoa.nome }),
            // Atribuição cancelada numa tarefa que segue = pessoa removida.
            pessoa.status === 'CANCELADA' && tarefa.status !== 'CANCELADA'
              ? elemento('span', { classe: 'selo selo-neutro', texto: 'Removido' })
              : permissoes?.eh_modelo ? null : seloStatus(pessoa.status));

            // Tarefa modelo não tem atendimento: nada de encaminhar.
            if (pessoa.pode_encaminhar && !permissoes?.eh_modelo) {
              const botao = elemento('button', {
                classe: 'link-acao', texto: 'Encaminhar',
                attrs: { type: 'button', title: `Encaminhar a atribuição de ${pessoa.nome}` }
              });
              botao.addEventListener('click', () => abrirEncaminhar({
                tarefaId: tarefa.id, destino, pessoa, aoConcluir: recarregar
              }).catch((erro) => toast('Erro', { tipo: 'erro', detalhe: erro.message })));
              linha.append(botao);
            }
            if (pessoa.pode_remover && ativos > 1) {
              const remover = elemento('button', {
                classe: 'link-acao link-remover', texto: 'Remover',
                attrs: { type: 'button', title: `Tirar ${pessoa.nome} desta tarefa` }
              });
              remover.addEventListener('click', async () => {
                const resposta = await perguntarRemocao({ tarefa: `#${tarefa.id} — ${tarefa.titulo}`, pessoa: pessoa.nome });
                if (!resposta) return;
                remover.disabled = true;
                try {
                  await requisitar(`/api/tarefas/${tarefa.id}/atribuicoes/${pessoa.atribuicao_id}/remover`, {
                    method: 'POST', body: JSON.stringify(resposta)
                  });
                  toast('Pessoa removida', { tipo: 'sucesso', detalhe: `${pessoa.nome} saiu da tarefa #${tarefa.id}.` });
                  await recarregar();
                } catch (erro) {
                  toast('Não foi possível remover', { tipo: 'erro', detalhe: erro.message });
                  remover.disabled = false;
                }
              });
              linha.append(remover);
            }
            return linha;
          })))),
      permissoes?.pode_atribuir ? (() => {
        const botao = elemento('button', {
          classe: 'link-acao', texto: '+ Atribuir pessoas',
          attrs: { type: 'button', title: 'Incluir pessoas de qualquer setor nesta tarefa' }
        });
        // Quem já está com a tarefa em aberto não aparece para escolher.
        const ocupados = new Set(destinos.flatMap((d) => d.responsaveis)
          .filter((r) => ['PENDENTE', 'EM_ANDAMENTO'].includes(r.status))
          .map((r) => Number(r.usuario_id)));
        botao.addEventListener('click', () => abrirAtribuir({ tarefa, ocupados, aoConcluir: recarregar })
          .catch((erro) => toast('Erro', { tipo: 'erro', detalhe: erro.message })));
        return botao;
      })() : null);

    // ---------- Checklist (várias, com nome) ----------
    // Itens sem grupo formam a checklist padrão; cada grupo é uma checklist
    // com nome (ex.: "Checklist Erick"), com seu próprio progresso.
    const feitos = checklist.filter((item) => item.concluido).length;

    async function adicionarItem(texto, grupo, campoFoco) {
      await requisitar(`/api/tarefas/${tarefa.id}/checklist`, {
        method: 'POST', body: JSON.stringify({ texto, grupo: grupo || null })
      });
      await recarregar();
      if (campoFoco) {
        dialog.querySelector(`.checklist-grupo[data-grupo="${CSS.escape(grupo ?? '')}"] .checklist-novo input`)?.focus();
      }
    }

    function barraProgresso(itens) {
      const ok = itens.filter((item) => item.concluido).length;
      return elemento('div', {
        classe: 'checklist-progresso',
        attrs: { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(itens.length), 'aria-valuenow': String(ok) }
      }, elemento('span', { attrs: { style: `width:${itens.length ? (ok / itens.length) * 100 : 0}%` } }));
    }

    // Bolinha com as iniciais (cor fixa por pessoa).
    function avatarPessoa(pessoa) {
      const partes = String(pessoa.nome).trim().split(/\s+/);
      const ini = ((partes[0]?.[0] ?? '') + (partes.length > 1 ? partes.at(-1)[0] : '')).toUpperCase();
      const cores = ['#e3101a', '#2563eb', '#16a34a', '#9333ea', '#ea580c', '#0891b2', '#db2777', '#4f46e5'];
      return elemento('span', {
        classe: 'avatar-mini', texto: ini,
        attrs: { title: pessoa.nome, style: `background:${cores[Number(pessoa.id) % cores.length]}` }
      });
    }

    function botaoIcone(icone, rotulo, classe, acao) {
      const botao = elemento('button', {
        classe: `botao-lixeira botao-item ${classe}`, attrs: { type: 'button', title: rotulo, 'aria-label': rotulo }
      });
      botao.innerHTML = `<svg class="icone" viewBox="0 0 24 24" aria-hidden="true"><use href="#${icone}"/></svg>`;
      botao.addEventListener('click', (evento) => { evento.preventDefault(); evento.stopPropagation(); acao(); });
      return botao;
    }

    // Vincular pessoas da tarefa ao item: só elas poderão marcá-lo.
    function vincularPessoas(item) {
      const dialogo = elemento('dialog', { classe: 'modal-pequeno modal-finalizar modal-reabrir modal-vincular' });
      const marcados = new Set(item.responsaveis.map((p) => Number(p.id)));
      const lista = elemento('div', { classe: 'vincular-lista' },
        ...pessoasTarefa.map((pessoa) => {
          const caixa = elemento('input', { attrs: { type: 'checkbox', value: String(pessoa.id) } });
          caixa.checked = marcados.has(Number(pessoa.id));
          return elemento('label', { classe: 'vincular-pessoa' }, caixa, avatarPessoa(pessoa),
            elemento('span', { texto: pessoa.nome }));
        }));
      const cancelar = elemento('button', { classe: 'botao-secundario', texto: 'Cancelar', attrs: { type: 'button' } });
      const salvar = elemento('button', { classe: 'botao-acao', texto: 'Salvar', attrs: { type: 'submit' } });
      cancelar.addEventListener('click', () => dialogo.close());
      const form = elemento('form', {},
        elemento('h2', { texto: 'Com quem fica este item?' }),
        elemento('p', { classe: 'modal-dica', texto: `"${item.texto}". Só as pessoas marcadas poderão dar o item como feito. Sem ninguém marcado, qualquer pessoa da tarefa pode.` }),
        lista,
        elemento('div', { classe: 'modal-acoes' }, cancelar, salvar));
      form.addEventListener('submit', async (evento) => {
        evento.preventDefault();
        salvar.disabled = true;
        try {
          await requisitar(`/api/tarefas/${tarefa.id}/checklist/${item.id}/responsaveis`, {
            method: 'PUT',
            body: JSON.stringify({ usuario_ids: [...lista.querySelectorAll('input:checked')].map((c) => Number(c.value)) })
          });
          dialogo.close();
          toast('Item vinculado', { tipo: 'sucesso', detalhe: item.texto, duracao: 3000 });
          await recarregar();
        } catch (erro) {
          toast('Não foi possível vincular', { tipo: 'erro', detalhe: erro.message });
          salvar.disabled = false;
        }
      });
      dialogo.append(form);
      document.body.append(dialogo);
      dialogo.addEventListener('close', () => dialogo.remove());
      dialogo.showModal();
    }

    async function definirLembrete(item) {
      const resposta = await pedirTextoEData({
        titulo: 'Lembrete do item',
        dica: `"${item.texto}". No dia, a tarefa aparece em "Hoje" no quadro de quem está com ela.`,
        rotulo: 'Descrição', placeholder: 'Ex.: cobrar o retorno do fornecedor sobre o orçamento.',
        valorTexto: item.lembrete_texto ?? '',
        comData: { rotulo: 'Data do lembrete', valor: item.lembrete_em ?? '', permitirVazio: Boolean(item.lembrete_em),
          rotuloVazio: 'Tirar o lembrete', textoOpcionalSemData: true }
      });
      if (!resposta) return;
      try {
        await requisitar(`/api/tarefas/${tarefa.id}/checklist/${item.id}/lembrete`, {
          method: 'PATCH', body: JSON.stringify({ data: resposta.data, texto: resposta.texto })
        });
        toast(resposta.data ? 'Lembrete salvo' : 'Lembrete removido',
          { tipo: 'sucesso', detalhe: resposta.data ? formatarDia(resposta.data) : item.texto, duracao: 3000 });
        await recarregar();
      } catch (erro) {
        toast('Lembrete não salvo', { tipo: 'erro', detalhe: erro.message });
      }
    }

    function mostrarLembrete(item) {
      const dialogo = elemento('dialog', { classe: 'modal-pequeno modal-finalizar modal-reabrir' });
      const fechar = elemento('button', { classe: 'botao-acao', texto: 'Fechar', attrs: { type: 'button' } });
      fechar.addEventListener('click', () => dialogo.close());
      dialogo.append(elemento('div', { classe: 'lembrete-info' },
        elemento('h2', { texto: `Lembrete — ${formatarDia(item.lembrete_em)}` }),
        elemento('p', { classe: 'modal-dica', texto: item.texto }),
        elemento('p', { classe: 'lembrete-texto', texto: item.lembrete_texto ?? '' }),
        elemento('div', { classe: 'modal-acoes' }, fechar)));
      document.body.append(dialogo);
      dialogo.addEventListener('close', () => dialogo.remove());
      dialogo.showModal();
    }

    // Edita o texto do item no lugar: Enter salva, Esc cancela.
    function editarItem(item, bloco) {
      const rotulo = bloco.querySelector('.checklist-item-texto');
      if (!rotulo || bloco.querySelector('.checklist-edicao')) return;
      // Campo do tamanho do texto: ocupa a largura toda do item e cresce
      // em altura conforme as linhas (textos longos quebram linha).
      const campo = elemento('textarea', {
        classe: 'checklist-edicao',
        attrs: { maxlength: '255', rows: '1', 'aria-label': 'Texto do item' }
      });
      campo.value = item.texto;
      const ajustarAltura = () => {
        campo.style.height = 'auto';
        campo.style.height = `${campo.scrollHeight + 2}px`;
      };
      campo.addEventListener('input', ajustarAltura);
      // Esc tira o campo da tela, o que dispara blur → salvar → voltar de
      // novo; a trava evita trocar duas vezes.
      let fechado = false;
      const voltar = () => {
        if (fechado) return;
        fechado = true;
        campo.replaceWith(rotulo);
      };
      let salvando = false;
      async function salvar() {
        if (fechado) return;
        const novo = campo.value.replace(/\s+/g, ' ').trim();
        if (!novo || novo === item.texto) return voltar();
        if (salvando) return;
        salvando = true;
        try {
          await requisitar(`/api/tarefas/${tarefa.id}/checklist/${item.id}/texto`, {
            method: 'PATCH', body: JSON.stringify({ texto: novo })
          });
          toast('Item corrigido', { tipo: 'sucesso', detalhe: novo, duracao: 3000 });
          await recarregar();
        } catch (erro) {
          salvando = false;
          toast('Item não alterado', { tipo: 'erro', detalhe: erro.message });
          campo.focus();
        }
      }
      // Clicar no campo não pode marcar/desmarcar a caixinha do item.
      campo.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); });
      campo.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); salvar(); }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); voltar(); }
      });
      campo.addEventListener('blur', () => { if (!salvando) salvar(); });
      rotulo.replaceWith(campo);
      ajustarAltura();
      campo.focus();
      campo.select();
    }

    function itemChecklist(item) {
      const vinculados = item.responsaveis ?? [];
      const caixa = elemento('input', {
        attrs: {
          type: 'checkbox', 'aria-label': item.texto,
          disabled: podeParticipar && item.pode_marcar ? null : true,
          title: item.pode_marcar ? null : `Só ${vinculados.map((p) => p.nome).join(', ')} pode marcar`
        }
      });
      caixa.checked = item.concluido;
      caixa.addEventListener('change', async () => {
        caixa.disabled = true;
        try {
          await requisitar(`/api/tarefas/${tarefa.id}/checklist/${item.id}`, {
            method: 'PATCH', body: JSON.stringify({ concluido: caixa.checked })
          });
          await recarregar();
        } catch (erro) {
          caixa.checked = !caixa.checked;
          caixa.disabled = false;
          toast('Checklist não atualizado', { tipo: 'erro', detalhe: erro.message });
        }
      });

      // Lembrete: data e balão (abre a descrição).
      const hoje = new Date().toLocaleDateString('sv-SE');
      const infoLembrete = item.lembrete_em
        ? elemento('div', {
            classe: `checklist-lembrete ${!item.concluido && item.lembrete_em <= hoje ? 'lembrete-chegou' : ''}`.trim()
          },
            elemento('span', { texto: `Lembrete ${formatarDia(item.lembrete_em)}` }),
            botaoIcone('i-balao', 'Ver a descrição do lembrete', 'botao-balao', () => mostrarLembrete(item)))
        : null;

      // Texto do item: quebra linha (não estoura a coluna) e links clicáveis.
      const textoItem = elemento('span', { classe: 'checklist-item-texto' },
        ...comFormatacao([item.texto], comEmojis));
      // Clicar no link abre o link (não marca/desmarca o item).
      textoItem.addEventListener('click', (evento) => {
        if (evento.target.closest('a')) evento.stopPropagation();
      });
      const texto = elemento('div', { classe: 'checklist-texto' }, textoItem, infoLembrete);

      const linha = elemento('li', {
        classe: item.concluido ? 'concluido' : '',
        attrs: { 'data-item': String(item.id) }
      });

      // Arrastar para mudar a ordem (pela alça à esquerda).
      if (podeParticipar && checklist.length > 1) {
        const alca = elemento('span', {
          classe: 'checklist-alca', attrs: { title: 'Arraste para mudar a ordem', 'aria-hidden': 'true' }
        });
        alca.innerHTML = '<svg class="icone" viewBox="0 0 24 24"><use href="#i-arrastar"/></svg>';
        alca.addEventListener('pointerdown', () => { linha.draggable = true; });
        linha.addEventListener('dragend', () => { linha.draggable = false; });
        linha.append(alca);
      }

      linha.append(elemento('label', {}, caixa, texto));

      if (vinculados.length) {
        linha.append(elemento('span', { classe: 'checklist-avatares' }, ...vinculados.map(avatarPessoa)));
      }
      if (item.pode_editar) {
        linha.append(botaoIcone('i-lapis', 'Editar o texto do item', 'botao-editar-item', () => editarItem(item, texto)));
      }
      if (item.pode_vincular) {
        linha.append(botaoIcone('i-pessoa-mais', 'Vincular pessoas a este item', 'botao-vincular', () => vincularPessoas(item)));
      }
      if (item.pode_lembrete) {
        linha.append(botaoIcone('i-calendario', item.lembrete_em ? 'Alterar o lembrete' : 'Colocar data de lembrete',
          `botao-lembrete ${item.lembrete_em ? 'ativo' : ''}`, () => definirLembrete(item)));
      }

      // Lixeira: só para quem criou o item.
      if (item.pode_excluir) {
        linha.append(botaoLixeira(`Excluir o item "${item.texto}"`, async () => {
          if (!confirm(`Excluir o item "${item.texto}"?`)) return;
          await requisitar(`/api/tarefas/${tarefa.id}/checklist/${item.id}`, { method: 'DELETE' });
          toast('Item excluído', { tipo: 'sucesso', detalhe: item.texto, duracao: 3000 });
          await recarregar();
        }));
      }
      return linha;
    }

    // Reordenar arrastando: solta o item antes/depois de outro da mesma lista
    // e grava a ordem de todos os itens da tarefa.
    function ativarReordenacao(lista) {
      let arrastado = null;
      lista.addEventListener('dragstart', (evento) => {
        arrastado = evento.target.closest('li');
        if (!arrastado) return;
        evento.dataTransfer.effectAllowed = 'move';
        evento.dataTransfer.setData('text/plain', arrastado.dataset.item);
        requestAnimationFrame(() => arrastado?.classList.add('arrastando'));
      });
      lista.addEventListener('dragover', (evento) => {
        if (!arrastado || arrastado.parentElement !== lista) return;
        evento.preventDefault();
        const alvo = evento.target.closest('li');
        if (!alvo || alvo === arrastado) return;
        const caixa = alvo.getBoundingClientRect();
        const depois = evento.clientY > caixa.top + caixa.height / 2;
        lista.insertBefore(arrastado, depois ? alvo.nextSibling : alvo);
      });
      lista.addEventListener('drop', (evento) => evento.preventDefault());
      lista.addEventListener('dragend', async () => {
        if (!arrastado) return;
        arrastado.classList.remove('arrastando');
        arrastado = null;
        const ids = [...dialog.querySelectorAll('.detalhe-checklist li[data-item]')].map((li) => Number(li.dataset.item));
        const antes = checklist.map((i) => Number(i.id));
        if (ids.join() === antes.join()) return;
        try {
          await requisitar(`/api/tarefas/${tarefa.id}/checklist-ordem`, { method: 'PATCH', body: JSON.stringify({ ids }) });
          await recarregar();
        } catch (erro) {
          toast('Ordem não salva', { tipo: 'erro', detalhe: erro.message });
          await recarregar();
        }
      });
    }

    function botaoLixeira(rotulo, acao) {
      const botao = elemento('button', {
        classe: 'botao-lixeira',
        attrs: { type: 'button', title: rotulo, 'aria-label': rotulo }
      });
      botao.innerHTML = '<svg class="icone" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-lixeira"/></svg>';
      botao.addEventListener('click', async (evento) => {
        evento.preventDefault();
        evento.stopPropagation();
        botao.disabled = true;
        try {
          await acao();
        } catch (erro) {
          toast('Não foi possível excluir', { tipo: 'erro', detalhe: erro.message });
        } finally {
          botao.disabled = false;
        }
      });
      return botao;
    }

    function formNovoItem(grupo) {
      const campo = elemento('input', {
        attrs: { maxlength: '255', placeholder: 'Adicionar item…', 'aria-label': `Novo item em ${grupo || 'Checklist'}` }
      });
      const form = elemento('form', { classe: 'checklist-novo' }, campo,
        elemento('button', { classe: 'link-acao', texto: 'Adicionar', attrs: { type: 'submit' } }));
      form.addEventListener('submit', async (evento) => {
        evento.preventDefault();
        const texto = campo.value.trim();
        if (!texto) return;
        campo.disabled = true;
        try {
          await adicionarItem(texto, grupo, true);
        } catch (erro) {
          campo.disabled = false;
          toast('Item não adicionado', { tipo: 'erro', detalhe: erro.message });
        }
      });
      return form;
    }

    // Agrupa mantendo a ordem em que cada checklist apareceu.
    const grupos = new Map();
    for (const item of checklist) {
      const nome = item.grupo ?? '';
      if (!grupos.has(nome)) grupos.set(nome, []);
      grupos.get(nome).push(item);
    }

    // Renomear uma checklist: troca o título por um campo (Enter salva, Esc cancela).
    function renomearGrupo(nome, titulo) {
      const atual = nome || 'Checklist';
      const campo = elemento('input', {
        classe: 'checklist-edicao checklist-grupo-edicao',
        attrs: { maxlength: '80', value: atual, 'aria-label': `Novo nome para ${atual}` }
      });
      titulo.replaceWith(campo);
      campo.focus();
      campo.select();
      let feito = false;
      const terminar = async (salvar) => {
        if (feito) return;
        feito = true;
        const para = campo.value.replace(/\s+/g, ' ').trim();
        if (!salvar || !para || para === atual) { campo.replaceWith(titulo); return; }
        try {
          await requisitar(`/api/tarefas/${tarefa.id}/checklist-grupo`, {
            method: 'PATCH', body: JSON.stringify({ de: nome || null, para })
          });
          toast('Checklist renomeada', { tipo: 'sucesso', detalhe: `${atual} → ${para}`, duracao: 3000 });
          await recarregar();
        } catch (erro) {
          toast('Nome não alterado', { tipo: 'erro', detalhe: erro.message });
          campo.replaceWith(titulo);
        }
      };
      campo.addEventListener('keydown', (evento) => {
        if (evento.key === 'Enter') { evento.preventDefault(); terminar(true); }
        if (evento.key === 'Escape') { evento.preventDefault(); evento.stopPropagation(); terminar(false); }
      });
      campo.addEventListener('blur', () => terminar(true));
    }

    // Subir/descer uma checklist inteira: grava a nova ordem de todos os itens.
    async function moverGrupo(nome, passo) {
      const ordem = [...grupos.keys()];
      const i = ordem.indexOf(nome);
      const j = i + passo;
      if (j < 0 || j >= ordem.length) return;
      [ordem[i], ordem[j]] = [ordem[j], ordem[i]];
      const ids = ordem.flatMap((g) => grupos.get(g).map((item) => Number(item.id)));
      try {
        await requisitar(`/api/tarefas/${tarefa.id}/checklist-ordem`, { method: 'PATCH', body: JSON.stringify({ ids }) });
        await recarregar();
      } catch (erro) {
        toast('Ordem não salva', { tipo: 'erro', detalhe: erro.message });
        await recarregar();
      }
    }

    const nomesGrupos = [...grupos.keys()];
    const blocosChecklist = [...grupos].map(([nome, itens], posicao) => {
      const ok = itens.filter((item) => item.concluido).length;
      const titulo = elemento('span', { classe: 'checklist-grupo-nome', texto: nome || 'Checklist' });
      const podeRenomear = itens.every((item) => item.pode_vincular);
      const renomear = podeRenomear
        ? botaoIcone('i-lapis', `Renomear a checklist "${nome || 'Checklist'}"`, 'botao-renomear-grupo',
          () => renomearGrupo(nome, titulo))
        : null;
      const mover = podeParticipar && nomesGrupos.length > 1
        ? elemento('span', { classe: 'checklist-grupo-mover' },
            (() => {
              const b = botaoIcone('i-seta-cima', 'Subir esta checklist', 'botao-subir-grupo', () => moverGrupo(nome, -1));
              b.disabled = posicao === 0;
              return b;
            })(),
            (() => {
              const b = botaoIcone('i-seta-baixo', 'Descer esta checklist', 'botao-descer-grupo', () => moverGrupo(nome, 1));
              b.disabled = posicao === nomesGrupos.length - 1;
              return b;
            })())
        : null;
      // Checklist com nome inteira na lixeira: só se todos os itens forem meus.
      const excluirGrupo = nome && itens.every((item) => item.pode_excluir)
        ? botaoLixeira(`Excluir a checklist "${nome}"`, async () => {
            if (!confirm(`Excluir a checklist "${nome}" com ${itens.length} ${itens.length === 1 ? 'item' : 'itens'}?`)) return;
            await requisitar(`/api/tarefas/${tarefa.id}/checklist?grupo=${encodeURIComponent(nome)}`, { method: 'DELETE' });
            toast('Checklist excluída', { tipo: 'sucesso', detalhe: nome, duracao: 3000 });
            await recarregar();
          })
        : null;
      return elemento('div', { classe: 'checklist-grupo', attrs: { 'data-grupo': nome } },
        elemento('h4', { classe: 'checklist-grupo-topo' },
          elemento('span', { classe: 'checklist-grupo-titulo' }, titulo, renomear),
          mover,
          elemento('small', { texto: `${ok}/${itens.length}` }),
          excluirGrupo),
        barraProgresso(itens),
        (() => {
          const lista = elemento('ul', { classe: 'detalhe-checklist' }, ...itens.map(itemChecklist));
          if (podeParticipar) ativarReordenacao(lista);
          return lista;
        })(),
        podeParticipar ? formNovoItem(nome) : null);
    });

    // "+ Nova checklist": nome + primeiro item.
    let novaChecklist = null;
    if (podeParticipar) {
      const nome = elemento('input', {
        attrs: { maxlength: '80', required: true, placeholder: 'Nome (ex.: Checklist Erick)', 'aria-label': 'Nome da nova checklist' }
      });
      const primeiro = elemento('input', {
        attrs: { maxlength: '255', required: true, placeholder: 'Primeiro item', 'aria-label': 'Primeiro item da nova checklist' }
      });
      const criar = elemento('button', { classe: 'botao-acao', texto: 'Criar', attrs: { type: 'submit' } });
      const cancelarNova = elemento('button', { classe: 'link-acao', texto: 'Cancelar', attrs: { type: 'button' } });
      const formNova = elemento('form', { classe: 'checklist-nova-form' }, nome, primeiro,
        elemento('div', {}, cancelarNova, criar));
      formNova.hidden = true;

      const abrirNova = elemento('button', { classe: 'link-acao', texto: '+ Nova checklist', attrs: { type: 'button' } });
      abrirNova.addEventListener('click', () => {
        formNova.hidden = false;
        abrirNova.hidden = true;
        nome.focus();
      });
      cancelarNova.addEventListener('click', () => {
        formNova.hidden = true;
        abrirNova.hidden = false;
      });
      formNova.addEventListener('submit', async (evento) => {
        evento.preventDefault();
        const grupo = nome.value.trim();
        if (grupos.has(grupo)) {
          toast('Já existe uma checklist com esse nome', { tipo: 'erro', detalhe: 'Adicione o item nela.' });
          return;
        }
        criar.disabled = true;
        try {
          await adicionarItem(primeiro.value.trim(), grupo, true);
        } catch (erro) {
          criar.disabled = false;
          toast('Checklist não criada', { tipo: 'erro', detalhe: erro.message });
        }
      });
      novaChecklist = elemento('div', { classe: 'checklist-nova' }, abrirNova, formNova);
    }

    const secaoChecklist = painel(
      checklist.length ? `Checklist · ${feitos}/${checklist.length}` : 'Checklist',
      // As checklists rolam por dentro quando passam do fim da coluna da esquerda.
      elemento('div', { classe: 'checklist-rolagem' },
        ...(checklist.length
          ? blocosChecklist
          : [elemento('p', { classe: 'vazio-inline', texto: 'Nenhum item.' }),
              podeParticipar ? formNovoItem('') : null])),
      novaChecklist);

    // ---------- Anexos ----------
    // Prints colados na resposta ficam só na conversa.
    const anexosVisiveis = arquivos.filter((a) => !a.imagem_inline);
    const listaAnexos = elemento('ul', { classe: 'detalhe-anexos' },
      ...anexosVisiveis.map((arquivo) => elemento('li', {},
        elemento('a', {
          texto: arquivo.nome_original,
          attrs: { href: `/api/anexos/${arquivo.codigo}`, target: '_blank', rel: 'noopener' }
        }),
        elemento('small', {
          texto: `${formatarTamanho(arquivo.tamanho_bytes)} · ${arquivo.enviado_por} · ${formatarDataHora(arquivo.criado_em)}`
        }))));

    const seletor = elemento('input', { attrs: { type: 'file', multiple: true, hidden: true } });
    const anexar = elemento('button', { classe: 'link-acao', texto: '+ Anexar arquivo', attrs: { type: 'button' } });
    const estadoEnvio = elemento('p', { classe: 'anexo-estado', attrs: { 'aria-live': 'polite' } });

    anexar.addEventListener('click', () => seletor.click());
    seletor.addEventListener('change', async () => {
      const escolhidos = [...seletor.files];
      seletor.value = '';
      anexar.disabled = true;
      let enviados = 0;

      for (const arquivo of escolhidos) {
        if (arquivo.size > LIMITE_ANEXO) {
          toast('Arquivo grande demais', { tipo: 'erro', detalhe: `${arquivo.name} passa de 25 MB.` });
          continue;
        }
        estadoEnvio.textContent = `Enviando ${arquivo.name}…`;
        try {
          await requisitar(`/api/tarefas/${tarefa.id}/anexos`, {
            method: 'POST',
            body: arquivo,
            headers: {
              'Content-Type': 'application/octet-stream',
              'X-Nome-Arquivo': encodeURIComponent(arquivo.name),
              'X-Tipo-Arquivo': arquivo.type || 'application/octet-stream'
            }
          });
          enviados++;
        } catch (erro) {
          toast('Anexo não enviado', { tipo: 'erro', detalhe: `${arquivo.name}: ${erro.message}` });
        }
      }

      estadoEnvio.textContent = '';
      anexar.disabled = false;
      if (enviados) await recarregar();
    });

    const secaoAnexos = painel('Anexos',
      anexosVisiveis.length ? listaAnexos : elemento('p', { classe: 'vazio-inline', texto: 'Nenhum anexo.' }),
      podeParticipar ? elemento('div', {}, anexar, seletor, estadoEnvio) : null);

    // Guarda onde a lista de checklists estava rolada (marcar um item recarrega).
    const rolagemAnterior = dialog.querySelector('.checklist-rolagem')?.scrollTop ?? 0;

    corpo.replaceChildren(...[
      meta,
      faixaPedido,
      tarefa.status === 'CANCELADA'
        ? elemento('div', { classe: 'faixa-cancelada' }, elemento('strong', { texto: 'Tarefa cancelada' }),
            elemento('span', { texto: 'Veja o motivo no histórico.' }))
        : null,
      recorrencia ? faixaRecorrencia(recorrencia, tarefa.id, recarregar) : null,
      elemento('div', { classe: 'detalhe-colunas' },
        elemento('div', { classe: 'detalhe-principal' }, descricao, secaoConversa),
        elemento('aside', { classe: 'detalhe-lateral' }, secaoResponsaveis, secaoChecklist, secaoAnexos))
    ].filter(Boolean));

    const lista = dialog.querySelector('.aba-conversa-area:not([hidden]) .detalhe-conversa');
    if (lista) lista.scrollTop = lista.scrollHeight;

    limitarChecklists();
    const principalNova = dialog.querySelector('.detalhe-principal');
    if (principalNova) observador.observe(principalNova);
    const rolagem = dialog.querySelector('.checklist-rolagem');
    if (rolagem) rolagem.scrollTop = rolagemAnterior;
  }

  // A coluna da direita termina junto com a da esquerda: o que passar disso
  // nas checklists vira rolagem só dentro delas (mínimo de 260px).
  function limitarChecklists() {
    const rolagem = dialog.querySelector('.checklist-rolagem');
    const principal = dialog.querySelector('.detalhe-principal');
    const lateral = dialog.querySelector('.detalhe-lateral');
    if (!rolagem || !principal || !lateral) return;
    const posicao = rolagem.scrollTop;
    rolagem.style.maxHeight = '';
    // Uma coluna só (tela estreita): sem limite.
    if (getComputedStyle(dialog.querySelector('.detalhe-colunas')).gridTemplateColumns.split(' ').length < 2) return;
    const sobra = lateral.getBoundingClientRect().bottom - principal.getBoundingClientRect().bottom;
    if (sobra <= 0) return;
    rolagem.style.maxHeight = `${Math.max(260, rolagem.scrollHeight - sobra)}px`;
    rolagem.scrollTop = posicao;
  }
  // Recalcula quando a janela muda de tamanho ou a coluna da esquerda cresce.
  const observador = new ResizeObserver(() => requestAnimationFrame(limitarChecklists));
  observador.observe(corpo);
  dialog.addEventListener('close', () => observador.disconnect());

  await carregar({ primeiraVez: true });
}

