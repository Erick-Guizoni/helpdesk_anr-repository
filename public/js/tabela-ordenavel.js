// Cabeçalho de tabela clicável, estilo explorador de arquivos, para listas que
// já estão inteiras na tela (Administração). Clicar ordena; clicar de novo
// inverte; a terceira vez volta à ordem que veio do servidor.
//
// colunas: [{ chave, rotulo, valor?: (item) => texto|número, ordenavel?: false }]
// estado:  { coluna: '', direcao: 'asc' } (o módulo guarda e passa sempre o mesmo)

import { elemento } from '/js/ui.js';

const comparador = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });

export function linhaCabecalho(colunas, estado, aoMudar) {
  return elemento('tr', {},
    ...colunas.map((coluna) => {
      if (coluna.ordenavel === false) return elemento('th', { texto: coluna.rotulo });

      const ativa = estado.coluna === coluna.chave;
      const botao = elemento('button', {
        classe: `cabecalho-ordenar${ativa ? ' ativa' : ''}`,
        attrs: { type: 'button', title: `Ordenar por ${coluna.rotulo.toLowerCase()}` }
      },
      elemento('span', { texto: coluna.rotulo }),
      elemento('span', {
        classe: 'seta-ordem',
        texto: ativa ? (estado.direcao === 'asc' ? '▲' : '▼') : '↕',
        attrs: { 'aria-hidden': 'true' }
      }));

      botao.addEventListener('click', () => {
        if (!ativa) { estado.coluna = coluna.chave; estado.direcao = 'asc'; }
        else if (estado.direcao === 'asc') estado.direcao = 'desc';
        else estado.coluna = '';
        aoMudar();
      });

      return elemento('th', {
        attrs: { 'aria-sort': ativa ? (estado.direcao === 'asc' ? 'ascending' : 'descending') : 'none' }
      }, botao);
    }));
}

export function ordenar(lista, colunas, estado) {
  const coluna = colunas.find((c) => c.chave === estado.coluna);
  if (!coluna) return lista;
  const valor = coluna.valor ?? ((item) => item[coluna.chave]);
  const sinal = estado.direcao === 'desc' ? -1 : 1;

  return [...lista].sort((a, b) => {
    const va = valor(a);
    const vb = valor(b);
    const vazioA = va === null || va === undefined || va === '';
    const vazioB = vb === null || vb === undefined || vb === '';
    if (vazioA || vazioB) return vazioA === vazioB ? 0 : vazioA ? 1 : -1; // vazios sempre no fim
    if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * sinal;
    return comparador.compare(String(va), String(vb)) * sinal;
  });
}

// Para buscas: ignora maiúsculas e acentos.
export function normalizar(texto) {
  return String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

// Barra simples de busca + situação, para Empresas e Setores.
// estado: { texto, situacao }; opcoesSituacao: [[valor, rótulo], ...]
export function barraBusca(estado, dica, opcoesSituacao, resultado, aoMudar) {
  const busca = elemento('input', {
    attrs: { type: 'search', value: estado.texto, placeholder: dica, autocomplete: 'off', 'aria-label': 'Buscar' }
  });
  const situacao = elemento('select', { attrs: { 'aria-label': 'Situação' } },
    ...opcoesSituacao.map(([valor, rotulo]) => elemento('option', { texto: rotulo, attrs: { value: valor } })));
  situacao.value = estado.situacao;

  busca.addEventListener('input', () => { estado.texto = busca.value; aoMudar(); });
  situacao.addEventListener('change', () => { estado.situacao = situacao.value; aoMudar(); });

  return elemento('div', { classe: 'consulta-filtros kanban-filtros admin-busca', attrs: { role: 'search' } },
    elemento('label', { classe: 'filtro filtro-texto' }, elemento('span', { texto: 'Buscar' }), busca),
    elemento('label', { classe: 'filtro' }, elemento('span', { texto: 'Situação' }), situacao),
    elemento('div', { classe: 'filtro-acoes' }, resultado));
}
