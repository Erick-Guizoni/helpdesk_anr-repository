// Página inicial: saudação, quatro números clicáveis e as próximas tarefas.

import { elemento, formatarDia, situacaoPrazo } from '/js/ui.js';
import { atualizarContadores } from '/js/eventos.js';

function saudacao() {
  const hora = new Date().getHours();
  if (hora < 12) return 'Bom dia';
  if (hora < 18) return 'Boa tarde';
  return 'Boa noite';
}

function cartaoNumero({ classe, valor, rotulo, dica, modulo }) {
  const botao = elemento('button', {
    classe: `numero ${classe}${valor ? '' : ' zerado'}`,
    attrs: { type: 'button', 'data-ir-para': modulo }
  },
  elemento('span', { classe: 'numero-valor', texto: String(valor ?? 0) }),
  elemento('span', { classe: 'numero-rotulo', texto: rotulo }),
  elemento('span', { classe: 'numero-dica', texto: dica }));

  botao.addEventListener('click', () => {
    document.querySelector(`[data-modulo="${modulo}"]`)?.click();
  });

  return botao;
}

function seloPrazo(tarefa) {
  if (tarefa.prioridade === 'URGENTE') {
    return elemento('span', { classe: 'selo selo-urgente', texto: 'Urgente' });
  }

  const situacao = situacaoPrazo(tarefa.vencimento);
  // Vencida, mas o responsável replanejou para hoje ou depois: não é atrasada.
  const plano = tarefa.planejado_para;
  if (situacao === 'atrasada' && plano && situacaoPrazo(plano) !== 'atrasada') {
    return elemento('span', {
      classe: 'selo selo-hoje',
      texto: `Venceu em ${formatarDia(tarefa.vencimento).slice(0, 5)} · plano ${formatarDia(plano).slice(0, 5)}`
    });
  }
  if (situacao === 'atrasada') {
    return elemento('span', {
      classe: 'selo selo-atrasada',
      texto: `Atrasada · ${formatarDia(tarefa.vencimento)}`
    });
  }
  if (situacao === 'hoje') {
    return elemento('span', { classe: 'selo selo-hoje', texto: 'Vence hoje' });
  }
  return elemento('span', {
    classe: 'selo selo-neutro',
    texto: situacao === 'sem-data' ? 'Sem prazo' : formatarDia(tarefa.vencimento)
  });
}

function linhaTarefa(tarefa) {
  const linha = elemento('button', {
    classe: `linha-tarefa${tarefa.prioridade === 'URGENTE' ? ' urgente' : ''}`,
    attrs: { type: 'button' }
  },
  elemento('span', {},
    elemento('strong', { texto: `#${tarefa.tarefa_id} — ${tarefa.titulo}` }),
    elemento('small', {
      texto: [tarefa.setor, `Autor: ${tarefa.autor}`].filter(Boolean).join(' · ')
    })
  ),
  seloPrazo(tarefa));

  linha.addEventListener('click', async () => {
    const { abrirDetalheTarefa } = await import('/js/detalhe-tarefa.js');
    await abrirDetalheTarefa(tarefa.tarefa_id, {
      aoFechar: () => document.querySelector('.home') && carregarHome(document.querySelector('#conteudo'), usuarioDaHome)
    });
  });

  return linha;
}

let usuarioDaHome = null;

export async function carregarHome(conteudo, usuario) {
  usuarioDaHome = usuario;
  const resumo = await atualizarContadores();

  const dataHoje = new Date().toLocaleDateString('pt-BR', {
    weekday: 'long', day: 'numeric', month: 'long'
  });

  const cabecalho = elemento('header', { classe: 'home-saudacao' },
    elemento('h1', { texto: `${saudacao()}, ${usuario.nome.split(' ')[0]}.` }),
    elemento('p', { texto: dataHoje.charAt(0).toUpperCase() + dataHoje.slice(1) })
  );

  if (!resumo) {
    conteudo.replaceChildren(cabecalho,
      elemento('p', { classe: 'vazio', texto: 'Não foi possível carregar o resumo.' }));
    return;
  }

  const numeros = elemento('div', { classe: 'home-numeros' },
    cartaoNumero({
      classe: 'numero-aberto', valor: resumo.em_aberto, modulo: 'caixa',
      rotulo: 'Em aberto', dica: 'Atribuídas a você, ainda não concluídas'
    }),
    cartaoNumero({
      classe: 'numero-atrasada', valor: resumo.atrasadas, modulo: 'atribuidas',
      rotulo: 'Atrasadas', dica: 'Vencimento já passou'
    }),
    cartaoNumero({
      classe: 'numero-urgente', valor: resumo.urgentes, modulo: 'urgentes',
      rotulo: 'Urgentes', dica: 'Resolver em até 5 minutos após abrir'
    }),
    cartaoNumero({
      classe: 'numero-reuniao', valor: resumo.reunioes_hoje, modulo: 'reunioes',
      rotulo: 'Reuniões hoje', dica: 'Agendadas com você'
    })
  );

  const lista = elemento('section', { classe: 'home-lista' },
    elemento('h2', { texto: 'Próximas tarefas' }));

  if (resumo.proximas.length) {
    lista.append(...resumo.proximas.map(linhaTarefa));
  } else {
    lista.append(elemento('p', {
      classe: 'vazio',
      texto: 'Nenhuma tarefa em aberto. Bom trabalho!'
    }));
  }

  conteudo.replaceChildren(
    elemento('div', { classe: 'home' }, cabecalho, numeros, lista)
  );
}
