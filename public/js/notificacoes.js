// Sino de notificações no topo.
// Mostra o que chegou (inclusive enquanto a pessoa estava com o app fechado):
// tarefas novas, urgentes, respostas, tarefas concluídas, reuniões e os
// alertas de urgência. Clicar num item marca como lido e abre a tarefa.

import { requisitar } from '/js/api.js';
import { elemento, formatarDataHora } from '/js/ui.js';

const botao = document.querySelector('#sino');
const painel = document.querySelector('#painel-notificacoes');
const contador = document.querySelector('#contador-notificacoes');

let abrirTarefa = null;
let notificacoes = [];
let naoLidas = 0;

// Título, ícone e cor de cada tipo gravado no banco.
const TIPOS = {
  TAREFA_NOVA: { titulo: 'Nova tarefa', icone: 'i-atribuidas', classe: 'tarefa' },
  URGENTE_NOVA: { titulo: 'Tarefa URGENTE', icone: 'i-urgente', classe: 'urgente' },
  URGENTE_2_MIN: { titulo: 'Urgente sem solução', icone: 'i-urgente', classe: 'urgente' },
  URGENTE_5_MIN: { titulo: 'Prazo de urgência excedido', icone: 'i-urgente', classe: 'urgente' },
  MENSAGEM: { titulo: 'Nova resposta', icone: 'i-mensagem', classe: '' },
  MENCAO: { titulo: 'Você foi mencionado', icone: 'i-mencao', classe: 'mencao' },
  TAREFA_CONCLUIDA: { titulo: 'Tarefa concluída', icone: 'i-check', classe: 'concluida' },
  REUNIAO_NOVA: { titulo: 'Nova reunião', icone: 'i-reunioes', classe: 'reuniao' },
  REUNIAO_CANCELADA: { titulo: 'Reunião cancelada', icone: 'i-reunioes', classe: 'reuniao' }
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

function desenhar() {
  const marcarTodas = elemento('button', {
    texto: 'Marcar todas como lidas',
    attrs: { type: 'button', disabled: naoLidas ? null : true }
  });
  marcarTodas.addEventListener('click', async () => {
    try {
      await marcarLidas(null);
      notificacoes.forEach((n) => { n.lida = true; });
      naoLidas = 0;
      mostrarContador();
      desenhar();
    } catch (erro) {
      console.error(erro);
    }
  });

  const topo = elemento('header', { classe: 'notif-topo' },
    elemento('h2', { texto: 'Notificações' }), marcarTodas);

  if (!notificacoes.length) {
    painel.replaceChildren(topo,
      elemento('p', { classe: 'notif-vazio', texto: 'Nenhuma notificação por enquanto.' }));
    return;
  }

  const lista = elemento('ul', { classe: 'notif-lista' },
    ...notificacoes.map((n) => {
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
        elemento('small', { texto: haQuanto(n.criado_em), attrs: { title: formatarDataHora(n.criado_em) } })),
      elemento('span', { classe: 'notif-ponto', attrs: { 'aria-label': n.lida ? null : 'não lida' } }));

      item.addEventListener('click', () => abrirNotificacao(n));
      return elemento('li', {}, item);
    }));

  painel.replaceChildren(topo, lista);
}

async function abrirNotificacao(n) {
  fechar();

  if (!n.lida) {
    n.lida = true;
    naoLidas = Math.max(0, naoLidas - 1);
    mostrarContador();
    marcarLidas([n.id]).catch((erro) => console.error(erro));
  }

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
    notificacoes = dados.notificacoes;
    naoLidas = Number(dados.nao_lidas) || 0;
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

  return atualizarSino({ balancar: true });
}
