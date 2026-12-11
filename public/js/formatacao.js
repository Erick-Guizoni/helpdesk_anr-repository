// Negrito, itálico e sublinhado na descrição, no estilo do WhatsApp:
//   *negrito*   _itálico_   __sublinhado__   (também aceita **negrito**)
// O texto continua sendo gravado como texto simples; a formatação é só na
// exibição, montando elementos (nunca HTML vindo do usuário).
// Links http(s) viram clicáveis e não são formatados por dentro.

import { elemento } from '/js/ui.js';

const LINK = /\bhttps?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]}'"]/gi;
const PADRAO = new RegExp([
  String.raw`\*\*(?=\S)([^\n]*?\S)\*\*`,                              // **negrito**
  String.raw`__(?=\S)([^\n]*?\S)__`,                                  // __sublinhado__
  String.raw`(?<![\p{L}\p{N}*])\*(?=[^\s*])([^\n*]*?[^\s*])?\*(?![\p{L}\p{N}*])`, // *negrito*
  String.raw`(?<![\p{L}\p{N}_])_(?=[^\s_])([^\n_]*?[^\s_])?_(?![\p{L}\p{N}_])`    // _itálico_
].join('|'), 'gu');

function formatarTexto(texto, transformar, nivel) {
  const saida = [];
  let ultimo = 0;
  for (const achado of texto.matchAll(PADRAO)) {
    if (achado.index > ultimo) saida.push(...transformar([texto.slice(ultimo, achado.index)]));
    const [inteiro, negritoDuplo, sublinhado, negrito, italico] = achado;
    let tag; let miolo;
    if (negritoDuplo !== undefined) { tag = 'strong'; miolo = negritoDuplo; }
    else if (sublinhado !== undefined) { tag = 'u'; miolo = sublinhado; }
    else if (inteiro.startsWith('*')) { tag = 'strong'; miolo = negrito ?? inteiro.slice(1, -1); }
    else { tag = 'em'; miolo = italico ?? inteiro.slice(1, -1); }
    const filhos = nivel < 3 ? formatarTexto(miolo, transformar, nivel + 1) : transformar([miolo]);
    saida.push(elemento(tag, {}, ...filhos));
    ultimo = achado.index + inteiro.length;
  }
  if (ultimo < texto.length) saida.push(...transformar([texto.slice(ultimo)]));
  return saida;
}

// partes: strings e elementos (ex.: imagens). transformar: aplicado ao texto
// puro que sobra (ex.: comEmojis). Devolve a lista de nós/strings.
export function comFormatacao(partes, transformar = (x) => x) {
  const saida = [];
  for (const parte of [].concat(partes)) {
    if (typeof parte !== 'string') { saida.push(parte); continue; }
    let ultimo = 0;
    for (const link of parte.matchAll(LINK)) {
      if (link.index > ultimo) saida.push(...formatarTexto(parte.slice(ultimo, link.index), transformar, 0));
      saida.push(elemento('a', {
        classe: 'link-descricao', texto: link[0],
        attrs: { href: link[0], target: '_blank', rel: 'noopener noreferrer' }
      }));
      ultimo = link.index + link[0].length;
    }
    if (ultimo < parte.length) saida.push(...formatarTexto(parte.slice(ultimo), transformar, 0));
  }
  return saida;
}

// Tira as marcas (para textos curtos, como prévias e notificações).
export function semFormatacao(texto) {
  return String(texto ?? '').replace(PADRAO, (inteiro, a, b, c, d) =>
    a ?? b ?? c ?? d ?? inteiro.slice(1, -1));
}

const MARCAS = {
  negrito: { marca: '*', rotulo: 'N', titulo: 'Negrito (Ctrl+B)', tecla: 'b' },
  italico: { marca: '_', rotulo: 'I', titulo: 'Itálico (Ctrl+I)', tecla: 'i' },
  sublinhado: { marca: '__', rotulo: 'S', titulo: 'Sublinhado (Ctrl+U)', tecla: 'u' }
};

// Põe (ou tira) a marca em volta do texto selecionado.
function alternar(campo, marca) {
  let inicio = campo.selectionStart;
  let fim = campo.selectionEnd;
  const valor = campo.value;

  // Seleção com espaço nas pontas (duplo clique no Windows pega o espaço).
  while (fim > inicio && /\s/.test(valor[fim - 1])) fim--;
  while (inicio < fim && /\s/.test(valor[inicio])) inicio++;
  const selecionado = valor.slice(inicio, fim);

  const antes = valor.slice(Math.max(0, inicio - marca.length), inicio);
  const depois = valor.slice(fim, fim + marca.length);
  // A dupla "__" não deve ser confundida com "_" + "_".
  const cercado = antes === marca && depois === marca &&
    !(marca === '_' && (valor[inicio - 2] === '_' || valor[fim + 1] === '_'));

  if (cercado) {
    campo.setRangeText(selecionado, inicio - marca.length, fim + marca.length, 'select');
  } else if (selecionado.length > marca.length * 2 &&
             selecionado.startsWith(marca) && selecionado.endsWith(marca)) {
    campo.setRangeText(selecionado.slice(marca.length, -marca.length), inicio, fim, 'select');
  } else if (selecionado) {
    // Marca linha por linha (as marcas não atravessam quebras de linha).
    const marcado = selecionado.split('\n')
      .map((linha) => (linha.trim() ? linha.replace(/^(\s*)(.*?)(\s*)$/, `$1${marca}$2${marca}$3`) : linha))
      .join('\n');
    campo.setRangeText(marcado, inicio, fim, 'select');
  } else {
    campo.setRangeText(marca + marca, inicio, fim, 'end');
    campo.setSelectionRange(inicio + marca.length, inicio + marca.length);
  }
  campo.focus();
  campo.dispatchEvent(new Event('input', { bubbles: true }));
}

// Barra com N / I / S acima do campo. Também liga Ctrl+B, Ctrl+I e Ctrl+U.
export function barraFormatacao(campo) {
  const barra = elemento('div', { classe: 'barra-formatacao', attrs: { role: 'toolbar', 'aria-label': 'Formatação' } });
  for (const [nome, { marca, rotulo, titulo }] of Object.entries(MARCAS)) {
    const botao = elemento('button', {
      classe: `formatacao-${nome}`, texto: rotulo,
      attrs: { type: 'button', title: titulo, 'aria-label': titulo }
    });
    // mousedown: não tira o foco (e a seleção) do campo.
    botao.addEventListener('mousedown', (evento) => evento.preventDefault());
    botao.addEventListener('click', () => alternar(campo, marca));
    barra.append(botao);
  }
  barra.append(elemento('span', { classe: 'formatacao-dica', texto: '*negrito*  _itálico_  __sublinhado__' }));

  campo.addEventListener('keydown', (evento) => {
    if (!(evento.ctrlKey || evento.metaKey) || evento.altKey || evento.shiftKey) return;
    const opcao = Object.values(MARCAS).find((m) => m.tecla === evento.key.toLowerCase());
    if (!opcao) return;
    evento.preventDefault();
    alternar(campo, opcao.marca);
  });
  return barra;
}
