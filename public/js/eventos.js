// Conexão de avisos em tempo real (SSE) e contadores das abas.
// Abre uma única conexão por aba do navegador em /api/eventos.

import { requisitar } from '/js/api.js';
import { toast, tocarAlerta, piscarTitulo } from '/js/ui.js';
import { atualizarSino, abrirSino } from '/js/notificacoes.js';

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
  const abrir = (id) => abrirTarefa && id && (() => abrirTarefa(id));

  fonte.addEventListener('tarefa-nova', (evento) => {
    const dados = JSON.parse(evento.data);
    toast('Nova tarefa recebida', {
      detalhe: `#${dados.tarefa_id} — ${dados.titulo}${dados.autor ? ` (de ${dados.autor})` : ''}`,
      aoClicar: abrir(dados.tarefa_id)
    });
    tocarAlerta('aviso');
    piscarTitulo('Nova tarefa');
    atualizarContadores();
    atualizarSino({ balancar: true });
    avisar('tarefa-nova', dados);
  });

  // Urgente nova: som forte, aviso fixo na tela e título da aba piscando.
  fonte.addEventListener('urgente-nova', (evento) => {
    const dados = JSON.parse(evento.data);
    toast('Tarefa URGENTE recebida', {
      tipo: 'urgente',
      detalhe: `#${dados.tarefa_id} — ${dados.titulo}${dados.autor ? ` (de ${dados.autor})` : ''}`,
      aoClicar: abrir(dados.tarefa_id)
    });
    tocarAlerta('urgente');
    piscarTitulo('⚠ URGENTE');
    atualizarContadores();
    atualizarSino({ balancar: true });
    avisar('urgente-nova', dados);
  });

  fonte.addEventListener('tarefa-mensagem', (evento) => {
    const dados = JSON.parse(evento.data);
    const detalheAberto = document.querySelector('#modal-detalhe-tarefa');
    // Se a própria tarefa já está aberta na tela, ela se atualiza sozinha.
    if (!detalheAberto?.textContent.includes(`#${dados.tarefa_id} —`)) {
      toast(`Nova resposta de ${dados.autor}`, {
        detalhe: `#${dados.tarefa_id} — ${dados.titulo}`,
        aoClicar: abrir(dados.tarefa_id)
      });
      tocarAlerta('aviso');
      piscarTitulo('Nova resposta');
    }
    atualizarSino({ balancar: true });
    avisar('tarefa-mensagem', dados);
  });

  // Alguém me mencionou com @ numa resposta.
  fonte.addEventListener('tarefa-mencao', (evento) => {
    const dados = JSON.parse(evento.data);
    toast(`${dados.autor} mencionou você`, {
      detalhe: `#${dados.tarefa_id} — ${dados.titulo}`,
      aoClicar: abrir(dados.tarefa_id),
      duracao: 9000
    });
    tocarAlerta('aviso');
    piscarTitulo('@ Você foi mencionado');
    atualizarSino({ balancar: true });
    avisar('tarefa-mensagem', dados); // detalhe aberto se atualiza sozinho
  });

  fonte.addEventListener('tarefa-concluida', (evento) => {
    const dados = JSON.parse(evento.data);
    toast('Tarefa concluída', {
      tipo: 'sucesso',
      detalhe: `#${dados.tarefa_id} — ${dados.titulo} (por ${dados.autor})`,
      aoClicar: abrir(dados.tarefa_id)
    });
    atualizarSino({ balancar: true });
    avisar('tarefa-concluida', dados);
  });

  // Cancelada pelo emitente, ou mudança/pedido de prazo.
  fonte.addEventListener('tarefa-cancelada', (evento) => {
    const dados = JSON.parse(evento.data);
    toast('Tarefa cancelada', {
      detalhe: `#${dados.tarefa_id} — ${dados.titulo} (por ${dados.autor})${dados.motivo ? `: ${dados.motivo}` : ''}`,
      duracao: 9000
    });
    atualizarSino({ balancar: true });
    atualizarContadores();
    avisar('tarefa-atualizada', dados);
  });
  fonte.addEventListener('tarefa-prazo', (evento) => {
    const dados = JSON.parse(evento.data);
    toast('Prazo da tarefa', {
      detalhe: `#${dados.tarefa_id} — ${dados.titulo}: ${dados.autor} ${dados.texto}`,
      duracao: 9000,
      aoClicar: abrir(dados.tarefa_id)
    });
    atualizarSino({ balancar: true });
    avisar('tarefa-atualizada', dados);
  });

  fonte.addEventListener('tarefa-removida', (evento) => {
    const dados = JSON.parse(evento.data);
    toast('Você foi retirado de uma tarefa', {
      detalhe: `#${dados.tarefa_id} — ${dados.titulo} (por ${dados.autor})${dados.motivo ? `: ${dados.motivo}` : ''}`,
      duracao: 9000
    });
    atualizarSino({ balancar: true });
    atualizarContadores();
    avisar('tarefa-atualizada', dados);
  });

  // Reaberta (informação nova) ou descrição alterada por quem criou.
  for (const [nome, titulo] of [
    ['tarefa-reaberta', 'Tarefa reaberta'],
    ['tarefa-editada', 'Tarefa alterada']
  ]) {
    fonte.addEventListener(nome, (evento) => {
      const dados = JSON.parse(evento.data);
      toast(titulo, {
        detalhe: nome === 'tarefa-reaberta'
          ? `#${dados.tarefa_id} — ${dados.titulo} (por ${dados.autor}): ${dados.motivo}`
          : `#${dados.tarefa_id} — ${dados.titulo}: ${dados.autor} alterou a descrição.`,
        duracao: 9000,
        aoClicar: abrir(dados.tarefa_id)
      });
      atualizarSino({ balancar: true });
      atualizarContadores();
      avisar('tarefa-atualizada', dados);
    });
  }

  fonte.addEventListener('tarefa-atualizada', (evento) => {
    const dados = JSON.parse(evento.data);
    atualizarContadores();
    avisar('tarefa-atualizada', dados);
  });

  // Relógio das urgências (services/urgencia.js no servidor).
  // 2 min da chegada sem solução: chega para o gestor do setor (bipe de gestor).
  // 5 min depois de aberta: gestor e responsável.
  for (const [nome, titulo] of [
    ['urgente-alerta', 'Urgente parada há 2 minutos'],
    ['urgente-excedido', 'Prazo de urgência excedido']
  ]) {
    fonte.addEventListener(nome, (evento) => {
      const dados = JSON.parse(evento.data);
      toast(titulo, {
        tipo: 'urgente',
        detalhe: dados.mensagem,
        aoClicar: abrir(dados.tarefa_id)
      });
      tocarAlerta('gestor');
      piscarTitulo('⚠ Urgente parada');
      atualizarContadores();
      atualizarSino({ balancar: true });
      avisar(nome, dados);
    });
  }

  fonte.addEventListener('reuniao-nova', (evento) => {
    const dados = JSON.parse(evento.data);
    const [ano, mes, dia] = dados.data.split('-');
    toast('Você foi incluído em uma reunião', {
      detalhe: `${dados.titulo} · ${dia}/${mes}/${ano} às ${dados.hora_inicio}`,
      aoClicar: () => document.querySelector('[data-modulo="reunioes"]')?.click()
    });
    tocarAlerta('aviso');
    atualizarContadores();
    atualizarSino({ balancar: true });
    avisar('reuniao-nova', dados);
  });

  // Reunião começa em 5 minutos (services/lembrete-reuniao.js): aviso na
  // tela com 3 bipes. Só chega para o responsável e os participantes.
  fonte.addEventListener('reuniao-lembrete', async (evento) => {
    const dados = JSON.parse(evento.data);
    piscarTitulo('📅 Reunião em 5 min');
    atualizarSino({ balancar: true });
    const { mostrarLembreteReuniao } = await import('/js/lembrete-reuniao.js');
    mostrarLembreteReuniao(dados);
  });

  // Manutenção agendada, começou, terminou, cancelada ou encerrada antes.
  fonte.addEventListener('manutencao-atualizada', async () => {
    atualizarSino({ balancar: true });
    const { atualizarManutencao } = await import('/js/manutencao.js');
    atualizarManutencao();
  });

  fonte.addEventListener('reuniao-alterada', (evento) => {
    const dados = JSON.parse(evento.data);
    toast('Reunião alterada', {
      detalhe: `${dados.titulo} — ${dados.autor}: ${dados.resumo}`,
      duracao: 10000,
      aoClicar: () => document.querySelector('[data-modulo="reunioes"]')?.click()
    });
    tocarAlerta('aviso');
    atualizarSino({ balancar: true });
    avisar('reuniao-atualizada', dados);
  });

  fonte.addEventListener('reuniao-atualizada', (evento) => {
    const dados = JSON.parse(evento.data);
    if (dados.status === 'CANCELADA') {
      toast('Reunião cancelada', { tipo: 'erro', detalhe: dados.titulo });
      atualizarSino({ balancar: true });
    } else if (dados.status === 'RETIRADO') {
      toast('Você foi retirado de uma reunião', { detalhe: dados.titulo });
      atualizarSino({ balancar: true });
    }
    atualizarContadores();
    avisar('reuniao-atualizada', dados);
  });

  // Ao reconectar (servidor reiniciado, VPN oscilou), os números podem ter
  // mudado enquanto a conexão estava fora.
  fonte.addEventListener('open', () => {
    atualizarContadores();
    atualizarSino();
  });
}

// Ao entrar: um aviso só com o que chegou enquanto a pessoa estava fora.
// O detalhe fica no sino; nada é marcado como lido aqui.
export function avisarPendentes({ naoLidas, urgentes }) {
  if (!naoLidas) return;
  toast(naoLidas === 1
    ? 'Você tem 1 notificação não lida'
    : `Você tem ${naoLidas} notificações não lidas`, {
    tipo: urgentes ? 'urgente' : 'info',
    detalhe: urgentes
      ? `${urgentes} ${urgentes === 1 ? 'é de urgência' : 'são de urgência'}. Clique para ver.`
      : 'Clique para ver o que chegou enquanto você estava fora.',
    aoClicar: () => abrirSino()
  });
  if (urgentes) tocarAlerta('urgente');
}
