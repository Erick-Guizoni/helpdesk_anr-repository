// Sino de notificações no topo.
// Mostra o que chegou (inclusive enquanto a pessoa estava com o app fechado):
// tarefas novas, urgentes, respostas, tarefas concluídas, reuniões e os
// alertas de urgência. Clicar num item abre a tarefa; só o ✓ marca como lido.

import { requisitar } from '/js/api.js';
import { elemento, formatarDataHora, toast } from '/js/ui.js';

const botao = document.querySelector('#sino');
const painel = document.querySelector('#painel-notificacoes');
const contador = document.querySelector('#contador-notificacoes');

let abrirTarefa = null;
let notificacoes = []; // pendentes (não lidas)
let lidas = [];
let naoLidas = 0;
let abaAtual = 'pendentes';
let conhecidas = null; // ids já vistos (para avisar no Windows só o que é novo)

// ---------------------------------------------------------------------------
// Avisos do Windows (igual ao WhatsApp Web): aparecem no canto da tela quando
// o helpdesk está aberto em segundo plano (minimizado ou em outra aba).
// Só funciona em endereço seguro (https) ou com o endereço liberado no
// navegador: scripts\windows\notificacoes\liberar-notificacoes.bat.
// ---------------------------------------------------------------------------
const avisosPossiveis = () => window.isSecureContext && 'Notification' in window;

function estadoAvisos() {
  if (!window.isSecureContext) return 'bloqueado-endereco';
  if (!('Notification' in window)) return 'sem-suporte';
  return Notification.permission; // 'default' | 'granted' | 'denied'
}

async function pedirPermissao() {
  if (!avisosPossiveis()) return;
  const resposta = await Notification.requestPermission();
  if (resposta === 'granted') {
    toast('Avisos do Windows ligados', { tipo: 'sucesso', detalhe: 'Você vai ver as notificações mesmo com o helpdesk minimizado.' });
    new Notification('Helpdesk ANR', { body: 'Pronto! Os avisos vão aparecer assim.', icon: '/img/icone-192.png?v=2', tag: 'helpdesk-teste' });
  } else if (resposta === 'denied') {
    toast('Avisos do Windows bloqueados', { tipo: 'erro', detalhe: 'Para liberar: cadeado ao lado do endereço > Notificações > Permitir.' });
  }
  if (!painel.hidden) desenhar();
}

// Botão "Testar": mostra um aviso na hora e diz o que pode estar faltando.
function testarAvisos() {
  const estado = estadoAvisos();
  if (estado === 'bloqueado-endereco') {
    toast('Avisos do Windows indisponíveis', {
      tipo: 'erro', duracao: 12000,
      detalhe: `O navegador não liberou o endereço ${location.origin}. Rode o configurar-computador.bat neste PC e feche/abra o navegador.`
    });
    return;
  }
  if (estado === 'default') { pedirPermissao(); return; }
  if (estado === 'denied') {
    toast('Avisos bloqueados no navegador', { tipo: 'erro', detalhe: 'Cadeado ao lado do endereço > Notificações > Permitir.' });
    return;
  }
  try {
    new Notification('Helpdesk ANR · Teste', {
      body: 'Se você está vendo isto no canto da tela, os avisos estão funcionando.',
      icon: '/img/icone-192.png?v=2', tag: 'helpdesk-teste'
    });
    toast('Aviso de teste enviado', {
      duracao: 12000,
      detalhe: 'Não apareceu no canto da tela? Confira no Windows: Configurações > Sistema > Notificações > Google Chrome (ou Microsoft Edge) ligado, e "Não incomodar" desligado.'
    });
  } catch (erro) {
    toast('Não foi possível mostrar o aviso', { tipo: 'erro', detalhe: erro.message });
  }
}

function mostrarNoWindows(n) {
  if (!avisosPossiveis() || Notification.permission !== 'granted') return;
  // Com o helpdesk na frente, o aviso da própria página já basta.
  if (document.visibilityState === 'visible' && document.hasFocus()) return;
  const tipo = TIPOS[n.tipo] ?? { titulo: 'Aviso' };
  try {
    const aviso = new Notification(`Helpdesk ANR · ${tipo.titulo}`, {
      body: n.mensagem,
      icon: '/img/icone-192.png?v=2',
      tag: `helpdesk-${n.id}`, // várias abas abertas: aparece uma vez só
      requireInteraction: ehUrgente(n.tipo) || n.tipo === 'REUNIAO_LEMBRETE'
    });
    aviso.onclick = () => {
      window.focus();
      aviso.close();
      abrirNotificacao(n);
    };
  } catch (erro) {
    console.error('Aviso do Windows não exibido:', erro);
  }
}

// Convite para ligar os avisos (uma vez por dia, enquanto não decidiu).
function convidarAvisos() {
  if (estadoAvisos() !== 'default') return;
  const chave = `helpdesk-convite-avisos-${new Date().toDateString()}`;
  try {
    if (localStorage.getItem(chave)) return;
    localStorage.setItem(chave, '1');
  } catch { /* sem storage */ }
  toast('Receber avisos no Windows?', {
    detalhe: 'Clique aqui para ver as notificações no canto da tela, como no WhatsApp.',
    duracao: 15000,
    aoClicar: pedirPermissao
  });
}

// Título, ícone e cor de cada tipo gravado no banco.
const TIPOS = {
  TAREFA_NOVA: { titulo: 'Nova tarefa', icone: 'i-atribuidas', classe: 'tarefa' },
  URGENTE_NOVA: { titulo: 'Tarefa URGENTE', icone: 'i-urgente', classe: 'urgente' },
  URGENTE_2_MIN: { titulo: 'Urgente sem solução', icone: 'i-urgente', classe: 'urgente' },
  URGENTE_5_MIN: { titulo: 'Prazo de urgência excedido', icone: 'i-urgente', classe: 'urgente' },
  MENSAGEM: { titulo: 'Nova resposta', icone: 'i-mensagem', classe: '' },
  MENCAO: { titulo: 'Você foi mencionado', icone: 'i-mencao', classe: 'mencao' },
  TAREFA_CONCLUIDA: { titulo: 'Tarefa concluída', icone: 'i-check', classe: 'concluida' },
  TAREFA_REABERTA: { titulo: 'Tarefa reaberta', icone: 'i-atribuidas', classe: 'tarefa' },
  TAREFA_EDITADA: { titulo: 'Tarefa alterada', icone: 'i-atribuidas', classe: 'tarefa' },
  TAREFA_REMOVIDA: { titulo: 'Retirado da tarefa', icone: 'i-atribuidas', classe: 'tarefa' },
  TAREFA_CANCELADA: { titulo: 'Tarefa cancelada', icone: 'i-atribuidas', classe: 'tarefa' },
  PRAZO_ALTERADO: { titulo: 'Vencimento alterado', icone: 'i-atribuidas', classe: 'tarefa' },
  PRAZO_SOLICITADO: { titulo: 'Pedido de novo prazo', icone: 'i-atribuidas', classe: 'tarefa' },
  PRAZO_ACEITO: { titulo: 'Novo prazo aceito', icone: 'i-check', classe: 'concluida' },
  PRAZO_RECUSADO: { titulo: 'Pedido de prazo recusado', icone: 'i-atribuidas', classe: 'tarefa' },
  CHECKLIST_VINCULADO: { titulo: 'Item do checklist com você', icone: 'i-atribuidas', classe: 'tarefa' },
  REUNIAO_NOVA: { titulo: 'Nova reunião', icone: 'i-reunioes', classe: 'reuniao' },
  REUNIAO_CANCELADA: { titulo: 'Reunião cancelada', icone: 'i-reunioes', classe: 'reuniao' },
  REUNIAO_ALTERADA: { titulo: 'Reunião alterada', icone: 'i-reunioes', classe: 'reuniao' },
  REUNIAO_LEMBRETE: { titulo: 'Reunião em 5 minutos', icone: 'i-reunioes', classe: 'reuniao' },
  MANUTENCAO: { titulo: 'Manutenção programada', icone: 'i-cone', classe: 'manutencao' }
};

function ehUrgente(tipo) {
  return tipo.startsWith('URGENTE');
}

function haQuanto(valor) {
  const segundos = (Date.now() - new Date(valor).getTime()) / 1000;
  if (segundos < 60) return 'agora mesmo';
  if (segundos < 3600) return `há ${Math.floor(segundos / 60)} min`;
  if (segundos < 86400) return `há ${Math.floor(segundos / 3600)} h`;
  if (segundos < 7 * 86400) {
    const dias = Math.floor(segundos / 86400);
    return dias === 1 ? 'ontem' : `há ${dias} dias`;
  }
  return formatarDataHora(valor);
}

function mostrarContador() {
  contador.textContent = naoLidas > 99 ? '99+' : String(naoLidas);
  contador.hidden = !naoLidas;
  botao.classList.toggle('tem-urgente',
    notificacoes.some((n) => !n.lida && ehUrgente(n.tipo)));
  botao.setAttribute('aria-label',
    naoLidas ? `Notificações: ${naoLidas} não lidas` : 'Notificações');
}

async function marcarLidas(ids) {
  await requisitar('/api/notificacoes/lidas', {
    method: 'POST',
    body: JSON.stringify(ids ? { ids } : {})
  });
}

// Passa notificações de Pendentes para Lidas na tela (o banco é avisado à parte).
function moverParaLidas(lista) {
  const ids = new Set(lista.map((n) => n.id));
  const agora = new Date().toISOString();
  for (const n of lista) { n.lida = true; n.lida_em = agora; }
  notificacoes = notificacoes.filter((n) => !ids.has(n.id));
  lidas = [...lista, ...lidas.filter((n) => !ids.has(n.id))]
    .sort((a, b) => new Date(b.criado_em) - new Date(a.criado_em) || b.id - a.id)
    .slice(0, 40);
  naoLidas = Math.max(0, naoLidas - lista.length);
  mostrarContador();
}

async function marcarUma(n) {
  moverParaLidas([n]);
  if (!painel.hidden) desenhar();
  try {
    await marcarLidas([n.id]);
  } catch (erro) {
    console.error(erro);
    atualizarSino();
  }
}

function itemNotificacao(n) {
  const tipo = TIPOS[n.tipo] ?? { titulo: 'Aviso', icone: 'i-sino', classe: '' };
  const icone = elemento('span', { classe: `notif-icone ${tipo.classe}`.trim(), attrs: { 'aria-hidden': 'true' } });
  icone.innerHTML = `<svg class="icone" viewBox="0 0 24 24"><use href="#${tipo.icone}"/></svg>`;

  const item = elemento('button', {
    classe: `notif-item${n.lida ? '' : ' nao-lida'}`,
    attrs: { type: 'button' }
  },
  icone,
  elemento('span', { classe: 'notif-texto' },
    elemento('strong', { texto: tipo.titulo }),
    elemento('span', { texto: n.mensagem }),
    elemento('small', { texto: haQuanto(n.criado_em), attrs: { title: formatarDataHora(n.criado_em) } })));
  item.addEventListener('click', () => abrirNotificacao(n));

  const li = elemento('li', { classe: 'notif-linha' }, item);
  if (!n.lida) {
    const marcar = elemento('button', {
      classe: 'notif-marcar',
      attrs: { type: 'button', title: 'Marcar como lida', 'aria-label': `Marcar como lida: ${tipo.titulo}` }
    });
    marcar.innerHTML = '<svg class="icone" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-check"/></svg>';
    marcar.addEventListener('click', (evento) => { evento.stopPropagation(); marcarUma(n); });
    li.append(marcar);
  }
  return li;
}

function desenhar() {
  const marcarTodas = elemento('button', {
    texto: 'Marcar todas como lidas',
    attrs: { type: 'button', disabled: notificacoes.length ? null : true }
  });
  marcarTodas.addEventListener('click', async (evento) => {
    evento.stopPropagation();
    const todas = [...notificacoes];
    moverParaLidas(todas);
    naoLidas = 0;
    mostrarContador();
    desenhar();
    try {
      await marcarLidas(null);
    } catch (erro) {
      console.error(erro);
      atualizarSino();
    }
  });

  const topo = elemento('header', { classe: 'notif-topo' },
    elemento('h2', { texto: 'Notificações' }), marcarTodas);

  // Abas: Pendentes (não lidas) e Lidas.
  const abas = elemento('div', { classe: 'notif-abas', attrs: { role: 'tablist' } },
    ...[['pendentes', 'Pendentes', naoLidas], ['lidas', 'Lidas', null]].map(([id, rotulo, total]) => {
      const aba = elemento('button', {
        classe: `notif-aba${abaAtual === id ? ' ativa' : ''}`,
        attrs: { type: 'button', role: 'tab', 'aria-selected': String(abaAtual === id) }
      }, elemento('span', { texto: rotulo }),
      total ? elemento('span', { classe: 'notif-aba-total', texto: total > 99 ? '99+' : String(total) }) : null);
      aba.addEventListener('click', (evento) => {
        evento.stopPropagation();
        abaAtual = id;
        desenhar();
      });
      return aba;
    }));

  // Linha sobre os avisos do Windows, conforme o estado.
  const estado = estadoAvisos();
  const testar = elemento('button', { classe: 'notif-testar', texto: 'Testar', attrs: { type: 'button' } });
  testar.addEventListener('click', (evento) => { evento.stopPropagation(); testarAvisos(); });
  let linhaAvisos;
  if (estado === 'default') {
    const ligar = elemento('button', { classe: 'notif-ligar', texto: 'Receber avisos no Windows', attrs: { type: 'button' } });
    ligar.addEventListener('click', (evento) => { evento.stopPropagation(); pedirPermissao(); });
    linhaAvisos = elemento('div', { classe: 'notif-windows' }, ligar);
  } else if (estado === 'granted') {
    linhaAvisos = elemento('div', { classe: 'notif-windows' },
      elemento('span', { texto: '✓ Avisos do Windows ligados' }), testar);
  } else if (estado === 'denied') {
    linhaAvisos = elemento('div', { classe: 'notif-windows' },
      elemento('span', { texto: 'Avisos do Windows bloqueados: cadeado ao lado do endereço > Notificações > Permitir.' }));
  } else {
    linhaAvisos = elemento('div', { classe: 'notif-windows' },
      elemento('span', { texto: 'Avisos do Windows indisponíveis neste computador.' }), testar);
  }

  const itens = abaAtual === 'pendentes' ? notificacoes : lidas;
  const corpo = itens.length
    ? elemento('ul', { classe: 'notif-lista' }, ...itens.map(itemNotificacao))
    : elemento('p', {
      classe: 'notif-vazio',
      texto: abaAtual === 'pendentes' ? 'Tudo em dia! Nenhuma notificação pendente.' : 'Nenhuma notificação lida ainda.'
    });

  painel.replaceChildren(topo, abas, linhaAvisos, corpo);
}

async function abrirNotificacao(n) {
  fechar();

  // Abrir não marca como lida: só o ✓ marca (a notificação fica em Pendentes).

  if (n.tarefa_id && abrirTarefa) {
    abrirTarefa(n.tarefa_id);
  } else if (n.tipo.startsWith('REUNIAO')) {
    document.querySelector('[data-modulo="reunioes"]')?.click();
  }
}

// Busca a lista e o número de não lidas. Chamado ao entrar e a cada evento.
export async function atualizarSino({ balancar = false } = {}) {
  try {
    const dados = await requisitar('/api/notificacoes');
    notificacoes = dados.pendentes ?? dados.notificacoes.filter((n) => !n.lida);
    lidas = dados.lidas ?? dados.notificacoes.filter((n) => n.lida);
    naoLidas = Number(dados.nao_lidas) || 0;

    // Novas (não vistas antes nesta aba) e não lidas: aviso do Windows.
    if (conhecidas) {
      for (const n of notificacoes) if (!n.lida && !conhecidas.has(n.id)) mostrarNoWindows(n);
    } else {
      conhecidas = new Set();
    }
    for (const n of notificacoes) conhecidas.add(n.id);
    mostrarContador();
    if (!painel.hidden) desenhar();

    if (balancar && naoLidas) {
      botao.classList.remove('balancar');
      void botao.offsetWidth; // reinicia a animação
      botao.classList.add('balancar');
    }
    return { naoLidas, urgentes: notificacoes.filter((n) => !n.lida && ehUrgente(n.tipo)).length };
  } catch (erro) {
    console.error('Não foi possível carregar as notificações:', erro);
    return { naoLidas, urgentes: 0 };
  }
}

export function abrirSino() {
  desenhar();
  painel.hidden = false;
  botao.setAttribute('aria-expanded', 'true');
  painel.querySelector('.notif-item, button')?.focus();
}

function fechar() {
  painel.hidden = true;
  botao.setAttribute('aria-expanded', 'false');
}

export function iniciarSino(opcoes = {}) {
  abrirTarefa = opcoes.abrirTarefa ?? null;

  botao.addEventListener('click', () => {
    if (painel.hidden) {
      abrirSino();
      atualizarSino(); // garante a lista mais recente
    } else {
      fechar();
    }
  });

  document.addEventListener('click', (evento) => {
    // Cliques num aviso (toast) podem ser justamente o que abriu o sino.
    if (!painel.hidden && !evento.target.closest('.sino, .toast')) fechar();
  });

  document.addEventListener('keydown', (evento) => {
    if (evento.key === 'Escape' && !painel.hidden) {
      fechar();
      botao.focus();
    }
  });

  setTimeout(convidarAvisos, 2500);

  // Reserva: confere o sino a cada minuto e ao voltar para a aba, mesmo se
  // a conexão em tempo real (SSE) cair ou for segurada por algum proxy.
  setInterval(() => atualizarSino(), 60 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') atualizarSino();
  });

  return atualizarSino({ balancar: true });
}
