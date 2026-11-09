// Conexão de avisos em tempo real (SSE) e contadores das abas.
// Abre uma única conexão por aba do navegador em /api/eventos.

import { requisitar } from '/js/api.js';
import { toast, tocarAlerta } from '/js/ui.js';

let fonte = null;
let ultimoResumo = null;
const ouvintes = new Set();

// Outros módulos podem reagir a eventos: aoAtualizar((evento, dados) => ...)
export function aoAtualizar(funcao) {
  ouvintes.add(funcao);
  return () => ouvintes.delete(funcao);
}

function avisar(evento, dados) {
  for (const funcao of ouvintes) {
    try { funcao(evento, dados); } catch (erro) { console.error(erro); }
  }
}

function mostrarContador(seletor, valor) {
  const contador = document.querySelector(seletor);
  if (!contador) return;
  contador.textContent = String(valor);
  contador.hidden = !valor;
}

// Busca os números atuais e atualiza os contadores das abas.
export async function atualizarContadores() {
  try {
    const resumo = await requisitar('/api/painel/resumo');
    ultimoResumo = resumo;

    mostrarContador('#contador-urgentes', resumo.urgentes);
    mostrarContador('#contador-caixa', resumo.em_aberto);

    document.querySelector('[data-modulo="urgentes"]')
      ?.classList.toggle('tem-urgentes', resumo.urgentes > 0);

    return resumo;
  } catch (erro) {
    console.error('Não foi possível atualizar os contadores:', erro);
    return ultimoResumo;
  }
}

export function resumoAtual() {
  return ultimoResumo;
}

export function iniciarEventos({ abrirTarefa } = {}) {
  if (fonte || !('EventSource' in window)) return;

  fonte = new EventSource('/api/eventos');

  fonte.addEventListener('tarefa-nova', (evento) => {
    const dados = JSON.parse(evento.data);
    toast('Nova tarefa recebida', {
      detalhe: `#${dados.tarefa_id} — ${dados.titulo}`,
      aoClicar: abrirTarefa && (() => abrirTarefa(dados.tarefa_id))
    });
    atualizarContadores();
    avisar('tarefa-nova', dados);
  });

  fonte.addEventListener('urgente-nova', (evento) => {
    const dados = JSON.parse(evento.data);
    toast('Tarefa URGENTE recebida', {
      tipo: 'urgente',
      detalhe: `#${dados.tarefa_id} — ${dados.titulo}`,
      aoClicar: abrirTarefa && (() => abrirTarefa(dados.tarefa_id))
    });
    tocarAlerta();
    atualizarContadores();
    avisar('urgente-nova', dados);
  });

  fonte.addEventListener('tarefa-mensagem', (evento) => {
    const dados = JSON.parse(evento.data);
    const detalheAberto = document.querySelector('#modal-detalhe-tarefa');
    // Se a própria tarefa já está aberta na tela, ela se atualiza sozinha.
    if (!detalheAberto?.textContent.includes(`#${dados.tarefa_id} —`)) {
      toast(`Nova resposta de ${dados.autor}`, {
        detalhe: `#${dados.tarefa_id} — ${dados.titulo}`,
        aoClicar: abrirTarefa && (() => abrirTarefa(dados.tarefa_id))
      });
    }
    avisar('tarefa-mensagem', dados);
  });

  fonte.addEventListener('tarefa-atualizada', (evento) => {
    const dados = JSON.parse(evento.data);
    atualizarContadores();
    avisar('tarefa-atualizada', dados);
  });

  // Relógio das urgências (services/urgencia.js no servidor).
  // 2 min: chega para o gestor do setor. 5 min: gestor e responsável.
  for (const [nome, titulo] of [
    ['urgente-alerta', 'Urgente sem solução há 2 minutos'],
    ['urgente-excedido', 'Prazo de urgência excedido']
  ]) {
    fonte.addEventListener(nome, (evento) => {
      const dados = JSON.parse(evento.data);
      toast(titulo, {
        tipo: 'urgente',
        detalhe: dados.mensagem,
        aoClicar: abrirTarefa && (() => abrirTarefa(dados.tarefa_id))
      });
      tocarAlerta();
      atualizarContadores();
      avisar(nome, dados);
    });
  }

  // Ao reconectar (servidor reiniciado, VPN oscilou), os números podem ter
  // mudado enquanto a conexão estava fora.
  fonte.addEventListener('open', () => atualizarContadores());

  mostrarNotificacoesPendentes(abrirTarefa);
}

// Alertas que chegaram enquanto a pessoa estava com o app fechado.
async function mostrarNotificacoesPendentes(abrirTarefa) {
  try {
    const { notificacoes } = await requisitar('/api/notificacoes');
    if (!notificacoes.length) return;

    // Um aviso só, para não cobrir a tela de quem acabou de entrar.
    if (notificacoes.length === 1) {
      const [aviso] = notificacoes;
      toast('Alerta enquanto você estava fora', {
        tipo: aviso.tipo.startsWith('URGENTE') ? 'urgente' : 'info',
        detalhe: aviso.mensagem,
        aoClicar: abrirTarefa && aviso.tarefa_id && (() => abrirTarefa(aviso.tarefa_id))
      });
    } else {
      toast(`${notificacoes.length} alertas enquanto você estava fora`, {
        tipo: notificacoes.some((n) => n.tipo.startsWith('URGENTE')) ? 'urgente' : 'info',
        detalhe: notificacoes[0].mensagem + ' Clique para ver as urgentes.',
        aoClicar: () => document.querySelector('[data-modulo="urgentes"]')?.click()
      });
    }

    await requisitar('/api/notificacoes/lidas', {
      method: 'POST',
      body: JSON.stringify({ ids: notificacoes.map((n) => n.id) })
    });
  } catch (erro) {
    console.error('Não foi possível buscar os avisos:', erro);
  }
}
