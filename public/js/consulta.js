// Tela 11 — Consulta de chamados (gestor e administrador).
// Painel estilo Power BI: filtros, indicadores, gráficos (evolução, situação,
// setores, responsáveis — clicar filtra a página) e a tabela paginada com
// exportação para Excel (CSV).
// O gestor só enxerga o próprio setor; quem garante isso é a API.

import { requisitar } from '/js/api.js';
import { elemento, formatarDia, formatarDataHora, seloStatus, hojeLocal } from '/js/ui.js';
import { cartao, graficoEvolucao, barraSituacao, ranking, legenda, esconderDica } from '/js/consulta-graficos.js';

let conteudoAtual = null;
let opcoes = null;

// Filtros mantidos enquanto a página estiver aberta.
const filtros = {
  de: hojeLocal(-30), ate: hojeLocal(), empresa_id: '', setor_id: '', responsavel_id: '', criador_id: '',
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

  // Buscar primeiro, à esquerda.
  const form = elemento('form', { classe: 'consulta-filtros' },
    elemento('label', { classe: 'filtro filtro-texto' }, elemento('span', { texto: 'Buscar' }), texto),
    elemento('label', { classe: 'filtro' }, elemento('span', { texto: 'De' }), de),
    elemento('label', { classe: 'filtro' }, elemento('span', { texto: 'Até' }), ate),
    select('empresa_id', 'Filial', opcoes.empresas.map((e) => [e.id, e.nome]), 'Todas'),
    select('setor_id', 'Setor', opcoes.setores.map((s) => [s.id, s.nome]),
      opcoes.escopo === 'setor' ? opcoes.setores[0]?.nome ?? 'Meu setor' : 'Todos'),
    select('responsavel_id', 'Responsável', opcoes.usuarios.map((u) => [u.id, u.nome]), 'Todos'),
    select('criador_id', 'Autor', (opcoes.autores ?? []).map((u) => [u.id, u.nome]), 'Todos'),
    select('status', 'Status', [
      ['PENDENTE', 'Pendente'], ['EM_ANDAMENTO', 'Em andamento'],
      ['CONCLUIDA', 'Concluída'], ['CANCELADA', 'Cancelada']
    ], 'Todos'),
    select('prioridade', 'Prioridade', [['NORMAL', 'Normal'], ['URGENTE', 'Urgente']], 'Todas'),
    select('situacao', 'Situação', [
      ['atrasadas', 'Atrasadas'], ['urgente_excedida', 'Urgência fora do prazo']
    ], 'Qualquer'),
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
      de: hojeLocal(-30), ate: hojeLocal(), empresa_id: '', setor_id: '', responsavel_id: '', criador_id: '',
      status: '', prioridade: '', situacao: '', texto: ''
    });
    pagina = 1;
    desenhar();
  });

  return form;
}

// Indicador do topo (cartão com número grande).
function numero(rotulo, valor, classe = '', dica = '') {
  return elemento('div', { classe: `bi-kpi ${classe}`.trim(), attrs: dica ? { title: dica } : {} },
    elemento('span', { classe: 'bi-kpi-rotulo', texto: rotulo }),
    elemento('strong', { texto: typeof valor === 'number' || /^\d+$/.test(String(valor ?? 0)) ? Number(valor ?? 0).toLocaleString('pt-BR') : String(valor) }));
}

// Clique num gráfico: filtra a página por aquele valor (clicar de novo tira).
function filtrarPor(chave, valor) {
  esconderDica();
  filtros[chave] = String(filtros[chave]) === String(valor) ? '' : String(valor);
  pagina = 1;
  desenhar();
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
  return elemento('div', { classe: 'consulta-bi', attrs: { 'aria-label': 'Indicadores' } },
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
      elemento('td', { texto: t.concluido_em ? formatarDataHora(t.concluido_em) : '—' }),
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
            ['vencimento', 'Vencimento'], ['conclusao', 'Data de conclusão'], ['resolucao', 'Resolução']]
            .map(([chave, titulo]) => cabecalhoColuna(chave, titulo)))),
      corpo));
}

async function desenhar() {
  const conteudo = conteudoAtual;
  if (!conteudo?.isConnected) return;

  const [dados, painel] = await Promise.all([
    requisitar(`/api/consulta?${parametros({ pagina })}`),
    requisitar(`/api/consulta/painel?${parametros()}`)
  ]);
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

  const kpis = elemento('section', { classe: 'bi-kpis', attrs: { 'aria-label': 'Resumo' } },
    numero('Chamados', Number(resumo.total), 'total'),
    numero('Em aberto', Number(resumo.em_aberto), 'aberto'),
    numero('Concluídos', Number(resumo.concluidas), 'concluido'),
    numero('Atrasados', Number(resumo.atrasadas), 'atrasado', 'Em aberto com vencimento já passado'),
    numero('Urgências fora do prazo', Number(resumo.urgentes_fora_do_prazo), 'urgente', 'Urgentes que passaram de 5 min depois de abertas'),
    numero('Tempo médio de resolução', duracao(resumo.media_minutos_resolucao), 'tempo', 'Da criação à conclusão'),
    numero('1ª resposta (mediana)', painel.resposta?.com_resposta ? duracao(painel.resposta.mediana_min) : '—', 'resposta',
      'Tempo até a primeira mensagem ou ação de alguém que não criou a tarefa (só abrir não conta). Metade das tarefas foi respondida em menos que isso.'));

  const r = painel.resposta ?? {};
  const geralPrazo = r.com_vencimento
    ? `Geral: ${Math.round((r.no_prazo / r.com_vencimento) * 100)}% concluídas até o vencimento (${r.no_prazo} de ${r.com_vencimento})`
    : 'Concluídas até o vencimento';
  const pctPrazo = (x) => `${Math.round((x.no_prazo / Math.max(1, x.com_vencimento)) * 100)}%`;
  const prazoPartes = (x) => [['concluidas', 'No prazo', x.no_prazo], ['pendente', 'Depois do vencimento', x.com_vencimento - x.no_prazo]];
  const prazoSetores = painel.prazo_setores.map((x) => ({ id: x.id, nome: x.nome, partes: prazoPartes(x), total: pctPrazo(x) }));
  const prazoPessoas = painel.prazo_responsaveis.map((x) => ({ id: x.id, nome: x.nome, partes: prazoPartes(x), total: pctPrazo(x) }));
  const replanejadas = painel.replanejadas.map((x) => ({
    id: x.id, nome: `#${x.id} ${x.titulo}`, partes: [['pendente', 'Mudanças de plano/prazo', x.trocas]], total: `${x.trocas}×`
  }));
  const abrirTarefa = async (id) => (await import('/js/detalhe-tarefa.js')).abrirDetalheTarefa(id, { aoFechar: () => desenhar() });

  const setores = painel.setores.map((x) => ({
    id: x.id, nome: x.nome,
    partes: [['criadas', 'Em aberto', x.em_aberto], ['concluidas', 'Demais', x.total - x.em_aberto]]
  }));
  const pessoas = painel.responsaveis.map((x) => ({
    id: x.id, nome: x.nome,
    partes: [['criadas', 'Em aberto', x.em_aberto], ['concluidas', 'Concluídas', x.concluidas]]
  }));

  conteudo.replaceChildren(
    elemento('div', { classe: 'tela-consulta painel-bi' },
      elemento('header', { classe: 'tela-cabecalho' },
        elemento('div', {},
          elemento('h1', { texto: 'Consulta' }),
          elemento('p', {
            texto: opcoes.escopo === 'setor'
              ? 'Chamados com destino no seu setor. Clique nos gráficos para filtrar.'
              : 'Todos os chamados de todas as filiais. Clique nos gráficos para filtrar.'
          })),
        elemento('div', { classe: 'tela-acoes' }, exportar)),
      barraFiltros(),
      kpis,
      elemento('section', { classe: 'bi-grade' },
        cartao('Criadas × concluídas', painel.passo === 'semana' ? 'Por semana, no período filtrado' : 'Por dia, no período filtrado',
          graficoEvolucao(painel.evolucao, painel.passo), null),
        cartao('Situação', 'Clique para filtrar',
          elemento('div', {}, barraSituacao(painel.situacao, (codigo) => filtrarPor('status', codigo)), indicadores(resumo)))),
      elemento('section', { classe: 'bi-grade bi-grade-meio' },
        cartao('Por setor', 'Os 8 com mais chamados · clique para filtrar',
          ranking(setores, { vazio: 'Sem chamados no período.', aoClicar: (id) => filtrarPor('setor_id', id), selecionado: filtros.setor_id }),
          legenda([['criadas', 'Em aberto'], ['concluidas', 'Concluídos/cancelados']])),
        cartao('Por responsável', 'Os 10 com mais chamados · clique para filtrar',
          ranking(pessoas, { vazio: 'Sem responsáveis no período.', aoClicar: (id) => filtrarPor('responsavel_id', id), selecionado: filtros.responsavel_id }),
          legenda([['criadas', 'Em aberto'], ['concluidas', 'Concluídas']]))),
      elemento('section', { classe: 'bi-grade bi-grade-prazos' },
        cartao('No prazo por setor', `${geralPrazo} · clique para filtrar`,
          ranking(prazoSetores, { vazio: 'Nenhuma concluída com vencimento no período.', aoClicar: (id) => filtrarPor('setor_id', id), selecionado: filtros.setor_id, proporcional: true }),
          legenda([['concluidas', 'No prazo'], ['pendente', 'Depois do vencimento']])),
        cartao('No prazo por responsável', 'Pela data em que cada um concluiu · clique para filtrar',
          ranking(prazoPessoas, { vazio: 'Nenhuma concluída com vencimento no período.', aoClicar: (id) => filtrarPor('responsavel_id', id), selecionado: filtros.responsavel_id, proporcional: true }),
          legenda([['concluidas', 'No prazo'], ['pendente', 'Depois do vencimento']])),
        cartao('Mais replanejadas', '3 ou mais mudanças de plano/prazo · clique para abrir',
          ranking(replanejadas, { vazio: 'Nenhuma tarefa replanejada 3 vezes ou mais.', aoClicar: abrirTarefa, dicaClique: 'Abrir' }),
          null)),
      cartao(`Chamados (${Number(resumo.total).toLocaleString('pt-BR')})`, 'Clique numa linha para abrir',
        elemento('div', {},
          itens.length
            ? tabela(itens)
            : elemento('p', { classe: 'vazio consulta-vazio', texto: 'Nenhum chamado com esses filtros.' }),
          paginacao))));
}

export async function carregarConsulta(conteudo) {
  conteudoAtual = conteudo;
  opcoes ??= await requisitar('/api/consulta/filtros');
  await desenhar();
}
