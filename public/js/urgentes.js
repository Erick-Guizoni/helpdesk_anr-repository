// Tela 6 — Urgentes.
// 2 minutos depois que a urgente chega, sem solução, o gestor do setor é
// avisado (mesmo que ninguém tenha aberto). Depois de aberta, o responsável
// tem 5 minutos; passou disso, o prazo é marcado como excedido. Quem faz isso
// é o servidor (services/urgencia.js). Esta tela só mostra o tempo correndo.

import { requisitar } from '/js/api.js';
import { elemento, formatarDataHora } from '/js/ui.js';

let conteudoAtual = null;
let relogio = null;

function mmss(segundos) {
  const s = Math.max(0, Math.floor(segundos));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

// O servidor manda quantos segundos já passaram (calculado no banco).
// A tela soma o tempo desde que recebeu a resposta, sem usar o relógio
// do computador como referência absoluta.
function criarCartao(item, { alertaMin, prazoMin, recebidoEm }) {
  const cartao = elemento('button', {
    classe: 'cartao-urgente',
    attrs: { type: 'button', 'aria-label': `Abrir urgente ${item.tarefa_id}: ${item.titulo}` }
  });

  const valor = elemento('strong', { classe: 'timer-valor' });
  const legenda = elemento('span', { classe: 'timer-legenda' });
  const timer = elemento('span', { classe: 'timer', attrs: { role: 'timer' } }, valor, legenda);

  function atualizar() {
    const passou = (performance.now() - recebidoEm) / 1000;
    const desdeQueChegou = item.segundos_atribuidos + passou;
    const gestorAvisado = item.alerta_gestor_em != null || desdeQueChegou >= alertaMin * 60;

    if (item.aberta_em == null) {
      timer.className = gestorAvisado ? 'timer alerta' : 'timer aguardando';
      valor.textContent = 'Não aberta';
      legenda.textContent = `recebida há ${mmss(desdeQueChegou)}${gestorAvisado ? ' · gestor avisado' : ''}`;
      return;
    }

    const segundos = item.segundos_abertos + passou;
    const prazo = prazoMin * 60;

    if (segundos >= prazo) {
      timer.className = 'timer excedido';
      valor.textContent = `+${mmss(segundos - prazo)}`;
      legenda.textContent = 'prazo excedido';
    } else if (gestorAvisado) {
      timer.className = 'timer alerta';
      valor.textContent = mmss(segundos);
      legenda.textContent = `de ${mmss(prazo)} · gestor avisado`;
    } else {
      timer.className = 'timer ok';
      valor.textContent = mmss(segundos);
      legenda.textContent = `de ${mmss(prazo)}`;
    }
  }

  atualizar();
  cartao.atualizarTimer = atualizar;

  const icone = elemento('span', { classe: 'urgente-icone', attrs: { 'aria-hidden': 'true' } });
  icone.innerHTML = '<svg class="icone" viewBox="0 0 24 24"><use href="#i-urgente"/></svg>';

  const corpo = elemento('span', { classe: 'urgente-corpo' },
    elemento('strong', { texto: `#${item.tarefa_id} — ${item.titulo}` }),
    elemento('small', {
      texto: [item.setor, `Autor: ${item.autor}`, `Filial: ${item.empresa_origem}`]
        .filter(Boolean).join(' · ')
    }),
    elemento('small', {
      classe: 'urgente-responsavel',
      texto: item.minha
        ? `Com você · criada ${formatarDataHora(item.criado_em)}`
        : `Com ${item.responsavel} · criada ${formatarDataHora(item.criado_em)}`
    }));

  cartao.append(icone, corpo, timer);

  cartao.addEventListener('click', async () => {
    const { abrirDetalheTarefa } = await import('/js/detalhe-tarefa.js');
    await abrirDetalheTarefa(item.tarefa_id, { aoFechar: recarregar });
  });

  return cartao;
}

function secao(titulo, itens, contexto) {
  if (!itens.length) return null;
  return elemento('section', { classe: 'urgentes-secao' },
    titulo ? elemento('h2', { texto: `${titulo} (${itens.length})` }) : null,
    elemento('div', { classe: 'urgentes-lista' },
      ...itens.map((item) => criarCartao(item, contexto))));
}

async function recarregar() {
  if (!conteudoAtual?.isConnected || !conteudoAtual.querySelector('.tela-urgentes')) return;
  await carregarUrgentes(conteudoAtual);
}

export async function carregarUrgentes(conteudo) {
  conteudoAtual = conteudo;
  clearInterval(relogio);

  const dados = await requisitar('/api/tarefas/urgentes');
  const contexto = {
    alertaMin: dados.alerta_gestor_min,
    prazoMin: dados.prazo_min,
    recebidoEm: performance.now()
  };

  const minhas = dados.itens.filter((item) => item.minha);
  const doSetor = dados.itens.filter((item) => !item.minha);

  const aviso = elemento('aside', { classe: 'urgentes-aviso' },
    elemento('span', { classe: 'urgentes-aviso-icone', attrs: { 'aria-hidden': 'true' } }),
    elemento('h2', { texto: 'Atenção!' }),
    elemento('p', {
      texto: `Tarefas urgentes devem ser resolvidas em até ${dados.prazo_min} minutos depois de abertas. ` +
        `Se em ${dados.alerta_gestor_min} minutos da chegada não estiver resolvida, o gestor do setor é avisado.`
    }),
    elemento('ul', { classe: 'urgentes-legenda' },
      elemento('li', { classe: 'ok', texto: `Até ${dados.alerta_gestor_min} min da chegada: no prazo` }),
      elemento('li', { classe: 'alerta', texto: `Após ${dados.alerta_gestor_min} min sem solução: gestor avisado` }),
      elemento('li', { classe: 'excedido', texto: `Mais de ${dados.prazo_min} min aberta: prazo excedido` })));
  aviso.querySelector('.urgentes-aviso-icone').innerHTML =
    '<svg class="icone" viewBox="0 0 24 24"><use href="#i-urgente"/></svg>';

  const lista = dados.itens.length
    ? elemento('div', {},
        secao(doSetor.length ? 'Minhas' : null, minhas, contexto),
        secao('Do meu setor', doSetor, contexto))
    : elemento('p', { classe: 'vazio urgentes-vazio', texto: 'Nenhuma urgência em aberto.' });

  conteudo.replaceChildren(
    elemento('div', { classe: 'tela-urgentes' },
      elemento('header', { classe: 'tela-cabecalho' },
        elemento('div', {},
          elemento('h1', { texto: 'Urgentes' }),
          elemento('p', { texto: `Gestor avisado ${dados.alerta_gestor_min} min após a chegada; prazo de ${dados.prazo_min} min depois de aberta.` }))),
      elemento('div', { classe: 'urgentes-corpo' }, aviso, lista)));

  // Um único relógio para todos os cartões; para sozinho ao sair da aba.
  relogio = setInterval(() => {
    if (!conteudo.querySelector('.tela-urgentes')) return clearInterval(relogio);
    conteudo.querySelectorAll('.cartao-urgente').forEach((c) => c.atualizarTimer?.());
  }, 1000);
}
