// Tela 5 — Caixa de entrada.
// Recebidas (minhas atribuições) ou Enviadas (tarefas que criei), com filtros,
// busca e destaque para o que ainda não foi lido.

import { requisitar } from '/js/api.js';
import {
  elemento, formatarDia, formatarDataHora, situacaoPrazo, seloStatus
} from '/js/ui.js';

const FILTROS = [
  ['tudo', 'Tudo'],
  ['abertas', 'Em aberto'],
  ['atrasadas', 'Atrasadas'],
  ['urgentes', 'Urgentes'],
  ['normais', 'Normais'],
  ['sem_data', 'Sem data'],
  ['concluidas', 'Concluídas']
];

// O estado fica guardado enquanto a página estiver aberta,
// para a caixa voltar como estava ao trocar de aba.
const estado = { caixa: 'recebidas', filtro: 'abertas', busca: '', pagina: 1, ordem: '', direcao: 'asc' };

// Cabeçalho da lista, estilo explorador de arquivos: clicar ordena;
// clicar de novo inverte; a terceira vez volta à ordem padrão.
function colunasCabecalho() {
  return [
    ['titulo', 'Tarefa'],
    ['pessoa', estado.caixa === 'recebidas' ? 'Autor' : 'Responsáveis'],
    ['filial', 'Filial'],
    ['vencimento', 'Vencimento'],
    ['data', estado.caixa === 'recebidas' ? 'Recebida' : 'Criada'],
    ['situacao', 'Situação']
  ];
}

function cabecalhoOrdenavel(aoOrdenar) {
  return elemento('div', { classe: 'inbox-cabecalho', attrs: { role: 'row' } },
    ...colunasCabecalho().map(([chave, rotulo]) => {
      const ativa = estado.ordem === chave;
      const botao = elemento('button', {
        classe: `cabecalho-ordenar${ativa ? ' ativa' : ''}`,
        attrs: {
          type: 'button',
          role: 'columnheader',
          'aria-sort': ativa ? (estado.direcao === 'asc' ? 'ascending' : 'descending') : 'none',
          title: `Ordenar por ${rotulo.toLowerCase()}`
        }
      },
      elemento('span', { texto: rotulo }),
      elemento('span', {
        classe: 'seta-ordem',
        texto: ativa ? (estado.direcao === 'asc' ? '▲' : '▼') : '↕',
        attrs: { 'aria-hidden': 'true' }
      }));
      botao.addEventListener('click', () => {
        if (!ativa) { estado.ordem = chave; estado.direcao = 'asc'; }
        else if (estado.direcao === 'asc') estado.direcao = 'desc';
        else estado.ordem = '';
        aoOrdenar();
      });
      return botao;
    }));
}
let conteudoAtual = null;

function linhaItem(item) {
  const urgente = item.prioridade === 'URGENTE';
  const status = estado.caixa === 'recebidas' ? item.status_atribuicao : item.status_tarefa;
  const prazo = situacaoPrazo(item.vencimento);
  const aberta = ['PENDENTE', 'EM_ANDAMENTO'].includes(status);

  const linha = elemento('button', {
    classe: [
      'item-inbox',
      urgente && aberta ? 'urgente' : '',
      item.lida ? '' : 'nao-lida'
    ].filter(Boolean).join(' '),
    attrs: { type: 'button' }
  });

  const principal = elemento('span', { classe: 'item-principal' },
    elemento('strong', { texto: `#${item.tarefa_id} — ${item.titulo}` }),
    elemento('small', {
      texto: [item.setor, item.assunto].filter(Boolean).join(' · ')
    })
  );

  const pessoa = estado.caixa === 'recebidas'
    ? elemento('span', { classe: 'item-coluna' },
        elemento('small', { texto: 'Autor' }),
        elemento('span', { texto: item.autor }))
    : elemento('span', { classe: 'item-coluna' },
        elemento('small', { texto: 'Responsáveis' }),
        elemento('span', { texto: item.responsaveis || '—' }));

  const filial = elemento('span', { classe: 'item-coluna' },
    elemento('small', { texto: 'Filial' }),
    elemento('span', { texto: item.empresa_origem }));

  const vencimento = elemento('span', {
    classe: `item-coluna${prazo === 'atrasada' && aberta ? ' atrasada' : ''}`
  },
  elemento('small', { texto: 'Vencimento' }),
  elemento('span', { texto: item.vencimento ? formatarDia(item.vencimento) : 'Sem data' }));

  const recebida = elemento('span', { classe: 'item-coluna' },
    elemento('small', { texto: estado.caixa === 'recebidas' ? 'Recebida' : 'Criada' }),
    elemento('span', {
      texto: formatarDataHora(estado.caixa === 'recebidas' ? item.atribuida_em : item.criado_em)
    }));

  const selos = elemento('span', { classe: 'item-selos' },
    urgente ? elemento('span', { classe: 'selo selo-urgente', texto: 'Urgente' }) : null,
    seloStatus(status));

  linha.append(principal, pessoa, filial, vencimento, recebida, selos);

  linha.addEventListener('click', async () => {
    const { abrirDetalheTarefa } = await import('/js/detalhe-tarefa.js');
    await abrirDetalheTarefa(item.tarefa_id, { aoFechar: () => recarregar() });
  });

  return linha;
}

async function buscar() {
  const parametros = new URLSearchParams({
    caixa: estado.caixa,
    filtro: estado.filtro,
    pagina: String(estado.pagina)
  });
  if (estado.busca) parametros.set('busca', estado.busca);
  if (estado.ordem) {
    parametros.set('ordem', estado.ordem);
    parametros.set('direcao', estado.direcao);
  }
  return requisitar(`/api/tarefas/caixa?${parametros}`);
}

async function recarregar({ manterPaginas = true } = {}) {
  if (!conteudoAtual?.isConnected || !conteudoAtual.querySelector('.tela-inbox')) return;
  if (!manterPaginas) estado.pagina = 1;
  await desenhar(conteudoAtual);
}

async function desenhar(conteudo) {
  // Recarrega todas as páginas já vistas, para não "perder" a rolagem.
  const paginas = estado.pagina;
  const itens = [];
  let total = 0;
  for (let p = 1; p <= paginas; p++) {
    estado.pagina = p;
    const dados = await buscar();
    itens.push(...dados.itens);
    total = dados.total;
  }

  // ---------- Topo: alternância, busca ----------
  const alternar = elemento('div', { classe: 'segmentado', attrs: { role: 'tablist' } },
    ...[['recebidas', 'Recebidas'], ['enviadas', 'Enviadas']].map(([valor, rotulo]) => {
      const botao = elemento('button', {
        texto: rotulo,
        classe: estado.caixa === valor ? 'ativo' : '',
        attrs: { type: 'button', role: 'tab', 'aria-selected': String(estado.caixa === valor) }
      });
      botao.addEventListener('click', () => {
        if (estado.caixa === valor) return;
        estado.caixa = valor;
        recarregar({ manterPaginas: false });
      });
      return botao;
    }));

  const campoBusca = elemento('input', {
    classe: 'campo-busca',
    attrs: {
      type: 'search',
      placeholder: 'Buscar por título, autor ou #número',
      value: estado.busca,
      'aria-label': 'Buscar tarefas'
    }
  });

  let espera = null;
  campoBusca.addEventListener('input', () => {
    clearTimeout(espera);
    espera = setTimeout(() => {
      estado.busca = campoBusca.value.trim();
      recarregar({ manterPaginas: false }).then(() => {
        const novo = conteudo.querySelector('.campo-busca');
        novo?.focus();
        novo?.setSelectionRange(novo.value.length, novo.value.length);
      });
    }, 350);
  });

  const cabecalho = elemento('header', { classe: 'tela-cabecalho' },
    elemento('div', {},
      elemento('h1', { texto: 'Caixa de entrada' }),
      elemento('p', {
        texto: estado.caixa === 'recebidas'
          ? 'Tarefas atribuídas a você.'
          : 'Tarefas que você criou e quem está cuidando de cada uma.'
      })
    ),
    elemento('div', { classe: 'tela-acoes' }, campoBusca, alternar)
  );

  // ---------- Lateral: filtros ----------
  const filtros = elemento('nav', { classe: 'inbox-filtros', attrs: { 'aria-label': 'Filtros' } },
    elemento('h2', { texto: 'Filtrar' }),
    ...FILTROS.map(([valor, rotulo]) => {
      const botao = elemento('button', {
        texto: rotulo,
        classe: estado.filtro === valor ? 'ativo' : '',
        attrs: { type: 'button', 'aria-pressed': String(estado.filtro === valor) }
      });
      botao.addEventListener('click', () => {
        estado.filtro = valor;
        recarregar({ manterPaginas: false });
      });
      return botao;
    }));

  // ---------- Lista ----------
  const lista = elemento('div', { classe: 'lista-inbox com-cabecalho' },
    cabecalhoOrdenavel(() => recarregar({ manterPaginas: false })));

  if (!itens.length) {
    lista.append(elemento('p', {
      classe: 'vazio',
      texto: estado.busca
        ? 'Nenhuma tarefa encontrada para esta busca.'
        : 'Nenhuma tarefa neste filtro.'
    }));
  } else {
    lista.append(...itens.map(linhaItem));
  }

  const rodape = elemento('p', {
    classe: 'inbox-rodape',
    texto: `${itens.length} de ${total} tarefa${total === 1 ? '' : 's'}`
  });

  if (itens.length < total) {
    const mais = elemento('button', {
      classe: 'botao-secundario',
      texto: 'Carregar mais',
      attrs: { type: 'button' }
    });
    mais.addEventListener('click', async () => {
      estado.pagina = paginas + 1;
      await desenhar(conteudo);
    });
    rodape.append(' ', mais);
  }

  estado.pagina = paginas;

  conteudo.replaceChildren(
    elemento('div', { classe: 'tela-inbox' },
      cabecalho,
      elemento('div', { classe: 'inbox-corpo' },
        filtros,
        elemento('div', {}, lista, rodape)))
  );
}

export async function carregarInbox(conteudo) {
  conteudoAtual = conteudo;
  estado.pagina = 1;
  await desenhar(conteudo);
}
