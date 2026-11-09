// Tela 11 — Consulta de chamados (gestor e administrador).
// Barra de filtros, resumo em números, tabela paginada e exportação para Excel (CSV).
// O gestor só enxerga o próprio setor; quem garante isso é a API.

import { requisitar } from '/js/api.js';
import { elemento, formatarDia, formatarDataHora, seloStatus, hojeLocal } from '/js/ui.js';

let conteudoAtual = null;
let opcoes = null;

// Filtros mantidos enquanto a página estiver aberta.
const filtros = {
  de: hojeLocal(-30), ate: hojeLocal(), empresa_id: '', setor_id: '', responsavel_id: '',
  status: '', prioridade: '', situacao: '', texto: ''
};
let pagina = 1;
// Ordenação pelo cabeçalho da tabela (vai junto para a exportação CSV).
const ordem = { coluna: '', direcao: 'asc' };

function parametros(extra = {}) {
  const p = new URLSearchParams();
  const comOrdem = ordem.coluna ? { ordem: ordem.coluna, direcao: ordem.direcao } : {};
  for (const [chave, valor] of Object.entries({ ...filtros, ...comOrdem, ...extra })) {
    if (valor !== '' && valor != null) p.set(chave, valor);
  }
  return p;
}

function duracao(minutos) {
  if (minutos == null) return '—';
  if (minutos < 60) return `${minutos} min`;
  const horas = minutos / 60;
  if (horas < 24) return `${horas.toFixed(1).replace('.', ',')} h`;
  return `${(horas / 24).toFixed(1).replace('.', ',')} dias`;
}

function select(nome, rotulo, itens, textoVazio) {
  const campo = elemento('select', { attrs: { name: nome, 'aria-label': rotulo } },
    elemento('option', { texto: textoVazio, attrs: { value: '' } }),
    ...itens.map(([valor, texto]) => elemento('option', { texto, attrs: { value: valor } })));
  campo.value = filtros[nome];
  return elemento('label', { classe: 'filtro' }, elemento('span', { texto: rotulo }), campo);
}

function barraFiltros() {
  const de = elemento('input', { attrs: { type: 'date', name: 'de', value: filtros.de } });
  const ate = elemento('input', { attrs: { type: 'date', name: 'ate', value: filtros.ate } });
  const texto = elemento('input', {
    attrs: { type: 'search', name: 'texto', value: filtros.texto, placeholder: 'Título ou #número' }
  });

  const form = elemento('form', { classe: 'consulta-filtros' },
    elemento('label', { classe: 'filtro' }, elemento('span', { texto: 'De' }), de),
    elemento('label', { classe: 'filtro' }, elemento('span', { texto: 'Até' }), ate),
    select('empresa_id', 'Filial', opcoes.empresas.map((e) => [e.id, e.nome]), 'Todas'),
    select('setor_id', 'Setor', opcoes.setores.map((s) => [s.id, s.nome]),
      opcoes.escopo === 'setor' ? opcoes.setores[0]?.nome ?? 'Meu setor' : 'Todos'),
    select('responsavel_id', 'Responsável', opcoes.usuarios.map((u) => [u.id, u.nome]), 'Todos'),
    select('status', 'Status', [
      ['PENDENTE', 'Pendente'], ['EM_ANDAMENTO', 'Em andamento'],
      ['CONCLUIDA', 'Concluída'], ['CANCELADA', 'Cancelada']
    ], 'Todos'),
    select('prioridade', 'Prioridade', [['NORMAL', 'Normal'], ['URGENTE', 'Urgente']], 'Todas'),
    select('situacao', 'Situação', [
      ['atrasadas', 'Atrasadas'], ['urgente_excedida', 'Urgência fora do prazo']
    ], 'Qualquer'),
    elemento('label', { classe: 'filtro filtro-texto' }, elemento('span', { texto: 'Buscar' }), texto),
    elemento('div', { classe: 'filtro-acoes' },
      elemento('button', { classe: 'botao-acao', texto: 'Filtrar', attrs: { type: 'submit' } }),
      elemento('button', { classe: 'botao-secundario', texto: 'Limpar', attrs: { type: 'reset' } })));

  form.addEventListener('submit', (evento) => {
    evento.preventDefault();
    for (const [chave, valor] of new FormData(form)) filtros[chave] = String(valor).trim();
    pagina = 1;
    desenhar();
  });

  form.addEventListener('reset', (evento) => {
    evento.preventDefault();
    Object.assign(filtros, {
      de: hojeLocal(-30), ate: hojeLocal(), empresa_id: '', setor_id: '', responsavel_id: '',
      status: '', prioridade: '', situacao: '', texto: ''
    });
    pagina = 1;
    desenhar();
  });

  return form;
}

function numero(rotulo, valor, classe = '') {
  return elemento('div', { classe: `consulta-numero ${classe}`.trim() },
    elemento('strong', { texto: String(valor ?? 0) }),
    elemento('span', { texto: rotulo }));
}

// ---------- Indicadores (BI) ----------
// Cartão com a porcentagem em destaque e uma barra de parte do todo.
// As duas partes da barra também aparecem escritas na legenda (cor nunca sozinha).
function porcentagem(parte, todo) {
  return todo > 0 ? Math.round((parte / todo) * 100) : null;
}

function indicador({ titulo, parte, todo, rotuloParte, rotuloResto, classe, explicacao, vazio }) {
  const pct = porcentagem(parte, todo);
  const resto = todo - parte;

  const barra = elemento('div', {
    classe: 'bi-barra',
    attrs: {
      role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': '100',
      'aria-valuenow': String(pct ?? 0), 'aria-label': titulo
    }
  });
  if (pct != null) {
    const cheio = elemento('span', { classe: 'bi-parte', attrs: { title: `${rotuloParte}: ${parte}` } });
    cheio.style.width = `${(parte / todo) * 100}%`;
    const vazioBarra = elemento('span', { classe: 'bi-resto', attrs: { title: `${rotuloResto}: ${resto}` } });
    vazioBarra.style.width = `${(resto / todo) * 100}%`;
    barra.append(cheio, vazioBarra);
  }

  return elemento('article', { classe: `bi-cartao ${classe}` },
    elemento('header', {},
      elemento('h2', { texto: titulo }),
      elemento('small', { texto: explicacao })),
    elemento('strong', { classe: 'bi-valor', texto: pct == null ? '—' : `${pct}%` }),
    barra,
    pct == null
      ? elemento('p', { classe: 'bi-legenda', texto: vazio })
      : elemento('p', { classe: 'bi-legenda' },
          elemento('span', { classe: 'bi-chave parte', texto: `${parte} ${rotuloParte}` }),
          elemento('span', { classe: 'bi-chave resto', texto: `${resto} ${rotuloResto}` })));
}

function indicadores(resumo) {
  const validas = Number(resumo.total) - Number(resumo.canceladas);
  return elemento('section', { classe: 'consulta-bi', attrs: { 'aria-label': 'Indicadores' } },
    indicador({
      titulo: 'Tarefas concluídas',
      explicacao: 'Do total do período, sem contar as canceladas',
      parte: Number(resumo.concluidas),
      todo: validas,
      rotuloParte: 'concluídas',
      rotuloResto: 'em aberto',
      classe: 'bi-geral',
      vazio: 'Nenhuma tarefa no período.'
    }),
    indicador({
      titulo: 'Urgentes resolvidas no prazo',
      explicacao: 'Das urgentes concluídas, quantas sem passar de 5 min depois de abertas',
      parte: Number(resumo.urgentes_no_prazo),
      todo: Number(resumo.urgentes_concluidas),
      rotuloParte: 'no prazo',
      rotuloResto: 'fora do prazo',
      classe: 'bi-urgentes',
      vazio: 'Nenhuma urgente concluída no período.'
    }));
}

// Cabeçalho clicável: ordena; clicar de novo inverte; a terceira volta ao padrão.
function cabecalhoColuna(chave, titulo) {
  const ativa = ordem.coluna === chave;
  const botao = elemento('button', {
    classe: `cabecalho-ordenar${ativa ? ' ativa' : ''}`,
    attrs: { type: 'button', title: `Ordenar por ${titulo.toLowerCase()}` }
  },
  elemento('span', { texto: titulo }),
  elemento('span', {
    classe: 'seta-ordem',
    texto: ativa ? (ordem.direcao === 'asc' ? '▲' : '▼') : '↕',
    attrs: { 'aria-hidden': 'true' }
  }));
  botao.addEventListener('click', () => {
    if (!ativa) { ordem.coluna = chave; ordem.direcao = 'asc'; }
    else if (ordem.direcao === 'asc') ordem.direcao = 'desc';
    else ordem.coluna = '';
    pagina = 1;
    desenhar();
  });
  return elemento('th', {
    attrs: { 'aria-sort': ativa ? (ordem.direcao === 'asc' ? 'ascending' : 'descending') : 'none' }
  }, botao);
}

function tabela(itens) {
  const corpo = elemento('tbody', {},
    ...itens.map((t) => {
      const linha = elemento('tr', {
        classe: [t.prioridade === 'URGENTE' ? 'urgente' : '', t.atrasada ? 'atrasada' : ''].join(' ').trim(),
        attrs: { tabindex: '0', 'aria-label': `Abrir tarefa ${t.id}` }
      },
      elemento('td', { classe: 'col-numero', texto: `#${t.id}` }),
      elemento('td', { classe: 'col-titulo' },
        elemento('strong', { texto: t.titulo }),
        elemento('small', { texto: `por ${t.autor}` })),
      elemento('td', { texto: t.empresa }),
      elemento('td', { texto: t.setores ?? '—' }),
      elemento('td', { texto: t.responsaveis ?? '—' }),
      elemento('td', {},
        t.prioridade === 'URGENTE' ? elemento('span', { classe: 'selo selo-urgente', texto: 'Urgente' }) : null,
        t.urgente_excedida ? elemento('span', { classe: 'selo selo-neutro', texto: '+5 min', attrs: { title: 'Urgência resolvida fora do prazo' } }) : null,
        seloStatus(t.status)),
      elemento('td', { texto: formatarDataHora(t.criado_em) }),
      elemento('td', { classe: t.atrasada ? 'texto-atrasado' : '', texto: t.vencimento ? formatarDia(t.vencimento) : '—' }),
      elemento('td', { texto: duracao(t.minutos_resolucao) }));

      const abrir = async () => {
        const { abrirDetalheTarefa } = await import('/js/detalhe-tarefa.js');
        await abrirDetalheTarefa(t.id, { aoFechar: () => desenhar() });
      };
      linha.addEventListener('click', abrir);
      linha.addEventListener('keydown', (evento) => { if (evento.key === 'Enter') abrir(); });
      return linha;
    }));

  return elemento('div', { classe: 'consulta-tabela-rolagem' },
    elemento('table', { classe: 'consulta-tabela' },
      elemento('thead', {},
        elemento('tr', {},
          ...[['numero', 'Nº'], ['titulo', 'Tarefa'], ['filial', 'Filial'], ['setor', 'Setor'],
            ['responsaveis', 'Responsáveis'], ['situacao', 'Situação'], ['criada', 'Criada'],
            ['vencimento', 'Vencimento'], ['resolucao', 'Resolução']]
            .map(([chave, titulo]) => cabecalhoColuna(chave, titulo)))),
      corpo));
}

async function desenhar() {
  const conteudo = conteudoAtual;
  if (!conteudo?.isConnected) return;

  const dados = await requisitar(`/api/consulta?${parametros({ pagina })}`);
  const { resumo, itens } = dados;
  const totalPaginas = Math.max(1, Math.ceil(resumo.total / dados.por_pagina));

  const exportar = elemento('a', {
    classe: 'botao-secundario',
    texto: 'Exportar para Excel (CSV)',
    attrs: { href: `/api/consulta?${parametros({ formato: 'csv' })}`, download: '' }
  });

  const paginacao = elemento('div', { classe: 'consulta-paginacao' });
  if (totalPaginas > 1) {
    const anterior = elemento('button', { classe: 'botao-secundario', texto: '‹ Anterior', attrs: { type: 'button', disabled: pagina <= 1 ? true : null } });
    const proxima = elemento('button', { classe: 'botao-secundario', texto: 'Próxima ›', attrs: { type: 'button', disabled: pagina >= totalPaginas ? true : null } });
    anterior.addEventListener('click', () => { pagina--; desenhar(); });
    proxima.addEventListener('click', () => { pagina++; desenhar(); });
    paginacao.append(anterior, elemento('span', { texto: `Página ${pagina} de ${totalPaginas}` }), proxima);
  }

  conteudo.replaceChildren(
    elemento('div', { classe: 'tela-consulta' },
      elemento('header', { classe: 'tela-cabecalho' },
        elemento('div', {},
          elemento('h1', { texto: 'Consulta' }),
          elemento('p', {
            texto: opcoes.escopo === 'setor'
              ? 'Chamados com destino no seu setor.'
              : 'Todos os chamados de todas as filiais.'
          })),
        elemento('div', { classe: 'tela-acoes' }, exportar)),
      barraFiltros(),
      indicadores(resumo),
      elemento('div', { classe: 'consulta-resumo' },
        numero('Chamados', resumo.total),
        numero('Em aberto', resumo.em_aberto, 'aberto'),
        numero('Concluídos', resumo.concluidas, 'concluido'),
        numero('Atrasados', resumo.atrasadas, 'atrasado'),
        numero('Urgências fora do prazo', resumo.urgentes_fora_do_prazo, 'urgente'),
        numero('Tempo médio de resolução', duracao(resumo.media_minutos_resolucao))),
      itens.length
        ? tabela(itens)
        : elemento('p', { classe: 'vazio consulta-vazio', texto: 'Nenhum chamado com esses filtros.' }),
      paginacao));
}

export async function carregarConsulta(conteudo) {
  conteudoAtual = conteudo;
  opcoes ??= await requisitar('/api/consulta/filtros');
  await desenhar();
}
