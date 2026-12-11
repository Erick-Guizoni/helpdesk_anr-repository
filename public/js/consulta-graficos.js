// Gráficos do painel da Consulta (estilo Power BI), em SVG/HTML puro.
// Cores por papel (validadas para daltonismo nos dois temas):
//   criadas / em andamento = azul, concluídas = verde-água, pendente = laranja,
//   cancelada = cinza. Valores sempre escritos ao lado (cor nunca sozinha).
// Todos têm dica ao passar o mouse; barras de setor e responsável filtram a
// página ao clicar (cross-filter).

import { elemento } from '/js/ui.js';

const SVG = 'http://www.w3.org/2000/svg';
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

function svg(tag, attrs = {}) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

function rotuloDia(iso) {
  const [, m, d] = iso.split('-');
  return `${d}/${MESES[Number(m) - 1]}`;
}

const num = (n) => Number(n ?? 0).toLocaleString('pt-BR');

// ---------- Dica flutuante (uma só, reaproveitada) ----------
let dica = null;
function mostrarDica(evento, conteudo) {
  if (!dica) {
    dica = elemento('div', { classe: 'bi-dica', attrs: { role: 'tooltip' } });
    document.body.append(dica);
  }
  dica.replaceChildren(...conteudo);
  dica.hidden = false;
  const largura = dica.offsetWidth;
  const altura = dica.offsetHeight;
  let x = evento.clientX + 14;
  let y = evento.clientY - altura - 12;
  if (x + largura > window.innerWidth - 8) x = evento.clientX - largura - 14;
  if (y < 8) y = evento.clientY + 16;
  dica.style.left = `${x}px`;
  dica.style.top = `${y}px`;
}
export function esconderDica() { if (dica) dica.hidden = true; }

function linhaDica(classe, rotulo, valor) {
  return elemento('div', { classe: 'bi-dica-linha' },
    elemento('span', { classe: `bi-ponto ${classe}` }), elemento('span', { texto: rotulo }), elemento('strong', { texto: valor }));
}

// ---------- Cartão do painel ----------
export function cartao(titulo, subtitulo, conteudo, extra = null) {
  return elemento('article', { classe: 'bi-painel' },
    elemento('header', { classe: 'bi-painel-topo' },
      elemento('div', {}, elemento('h2', { texto: titulo }), subtitulo ? elemento('small', { texto: subtitulo }) : ''),
      extra ?? ''),
    conteudo);
}

export function legenda(itens) {
  return elemento('div', { classe: 'bi-legenda-linha' },
    ...itens.map(([classe, rotulo]) => elemento('span', { classe: 'bi-legenda-item' },
      elemento('span', { classe: `bi-ponto ${classe}` }), rotulo)));
}

// ---------- Evolução: criadas x concluídas (linhas, com cruz e dica) ----------
export function graficoEvolucao(pontos, passo) {
  const caixa = elemento('div', { classe: 'bi-evolucao' });
  const totalCriadas = pontos.reduce((s, p) => s + p.criadas, 0);
  const totalConcluidas = pontos.reduce((s, p) => s + p.concluidas, 0);

  function desenhar() {
    const W = Math.max(320, caixa.clientWidth || 640);
    // Ocupa a altura do cartão (que acompanha a coluna ao lado).
    const H = Math.max(230, Math.min(520, caixa.clientHeight || 230));
    const m = { t: 12, r: 14, b: 28, l: 34 };
    const iw = W - m.l - m.r;
    const ih = H - m.t - m.b;
    const max = Math.max(4, ...pontos.map((p) => Math.max(p.criadas, p.concluidas)));
    const passoY = Math.ceil(max / 4);
    const topo = passoY * 4;
    const x = (i) => m.l + (pontos.length === 1 ? iw / 2 : (i / (pontos.length - 1)) * iw);
    const y = (v) => m.t + ih - (v / topo) * ih;

    const raiz = svg('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': `Criadas e concluídas por ${passo}` });
    // grade recessiva + eixo y
    for (let i = 0; i <= 4; i++) {
      const v = passoY * i;
      raiz.append(svg('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: 'bi-grade-linha' }));
      const t = svg('text', { x: m.l - 8, y: y(v) + 4, class: 'bi-eixo', 'text-anchor': 'end' });
      t.textContent = v;
      raiz.append(t);
    }
    // rótulos do eixo x (no máximo ~8)
    const cada = Math.max(1, Math.ceil(pontos.length / 8));
    pontos.forEach((p, i) => {
      const ultimo = pontos.length - 1;
      if (i !== ultimo && (i % cada || ultimo - i < cada)) return;
      const t = svg('text', { x: x(i), y: H - 8, class: 'bi-eixo', 'text-anchor': 'middle' });
      t.textContent = rotuloDia(p.dia);
      raiz.append(t);
    });
    // área suave das criadas + duas linhas
    const caminho = (campo) => pontos.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[campo]).toFixed(1)}`).join(' ');
    if (pontos.length > 1) {
      raiz.append(svg('path', { d: `${caminho('criadas')} L${x(pontos.length - 1)},${y(0)} L${x(0)},${y(0)} Z`, class: 'bi-area criadas' }));
    }
    raiz.append(svg('path', { d: caminho('criadas'), class: 'bi-linha criadas' }));
    raiz.append(svg('path', { d: caminho('concluidas'), class: 'bi-linha concluidas' }));

    // cruz + marcadores do ponto sob o mouse
    const cruz = svg('line', { y1: m.t, y2: m.t + ih, class: 'bi-cruz', visibility: 'hidden' });
    const mc = svg('circle', { r: 4.5, class: 'bi-marca criadas', visibility: 'hidden' });
    const mo = svg('circle', { r: 4.5, class: 'bi-marca concluidas', visibility: 'hidden' });
    const alvo = svg('rect', { x: m.l, y: m.t, width: iw, height: ih, fill: 'transparent' });
    raiz.append(cruz, mc, mo, alvo);

    alvo.addEventListener('mousemove', (evento) => {
      const caixaSvg = raiz.getBoundingClientRect();
      const px = ((evento.clientX - caixaSvg.left) / caixaSvg.width) * W;
      const i = Math.max(0, Math.min(pontos.length - 1,
        Math.round(pontos.length === 1 ? 0 : ((px - m.l) / iw) * (pontos.length - 1))));
      const p = pontos[i];
      for (const el of [cruz, mc, mo]) el.setAttribute('visibility', 'visible');
      cruz.setAttribute('x1', x(i)); cruz.setAttribute('x2', x(i));
      mc.setAttribute('cx', x(i)); mc.setAttribute('cy', y(p.criadas));
      mo.setAttribute('cx', x(i)); mo.setAttribute('cy', y(p.concluidas));
      mostrarDica(evento, [
        elemento('div', { classe: 'bi-dica-titulo', texto: passo === 'semana' ? `Semana de ${rotuloDia(p.dia)}` : rotuloDia(p.dia) }),
        linhaDica('criadas', 'Criadas', num(p.criadas)),
        linhaDica('concluidas', 'Concluídas', num(p.concluidas))]);
    });
    alvo.addEventListener('mouseleave', () => {
      for (const el of [cruz, mc, mo]) el.setAttribute('visibility', 'hidden');
      esconderDica();
    });
    caixa.replaceChildren(raiz);
  }

  const observador = new ResizeObserver(() => desenhar());
  observador.observe(caixa);
  requestAnimationFrame(desenhar);

  return elemento('div', { classe: 'bi-evolucao-bloco' },
    legenda([['criadas', `Criadas · ${num(totalCriadas)}`], ['concluidas', `Concluídas · ${num(totalConcluidas)}`]]),
    caixa);
}

// ---------- Situação: barra 100% segmentada + lista com números ----------
const SITUACOES = [
  ['PENDENTE', 'Pendente', 'pendente'],
  ['EM_ANDAMENTO', 'Em andamento', 'criadas'],
  ['CONCLUIDA', 'Concluída', 'concluidas'],
  ['CANCELADA', 'Cancelada', 'cancelada']
];
export function barraSituacao(situacao, aoClicar) {
  const porStatus = Object.fromEntries(situacao.map((s) => [s.status, s.total]));
  const total = situacao.reduce((s, x) => s + x.total, 0);
  const barra = elemento('div', { classe: 'bi-segmentos', attrs: { role: 'img', 'aria-label': 'Chamados por situação' } });
  const lista = elemento('ul', { classe: 'bi-situacoes' });
  for (const [codigo, rotulo, classe] of SITUACOES) {
    const valor = porStatus[codigo] ?? 0;
    const pct = total ? Math.round((valor / total) * 100) : 0;
    if (valor) {
      const seg = elemento('span', { classe: `bi-seg ${classe}` });
      seg.style.flexGrow = String(valor);
      seg.addEventListener('mousemove', (e) => mostrarDica(e, [linhaDica(classe, rotulo, `${num(valor)} (${pct}%)`)]));
      seg.addEventListener('mouseleave', esconderDica);
      seg.addEventListener('click', () => aoClicar?.(codigo));
      barra.append(seg);
    }
    const item = elemento('li', { attrs: { title: `Filtrar: ${rotulo}` } },
      elemento('span', { classe: `bi-ponto ${classe}` }),
      elemento('span', { texto: rotulo }),
      elemento('strong', { texto: num(valor) }),
      elemento('small', { texto: `${pct}%` }));
    item.addEventListener('click', () => aoClicar?.(codigo));
    lista.append(item);
  }
  if (!total) barra.append(elemento('span', { classe: 'bi-seg vazio' }));
  return elemento('div', { classe: 'bi-situacao' }, barra, lista);
}

// ---------- Ranking (barras horizontais, empilhadas em aberto + concluídas) ----------
// itens: [{ id, nome, partes: [[classe, rotulo, valor], ...], total? }]
// proporcional: cada barra ocupa a largura toda (partes em % do próprio total);
// item.total (texto) substitui o número à direita.
export function ranking(itens, { vazio, aoClicar, selecionado, proporcional = false, dicaClique = 'Filtrar por' }) {
  if (!itens.length) return elemento('p', { classe: 'bi-vazio', texto: vazio });
  const maximo = Math.max(1, ...itens.map((i) => i.partes.reduce((s, p) => s + p[2], 0)));
  return elemento('ol', { classe: 'bi-ranking' }, ...itens.map((item) => {
    const total = item.partes.reduce((s, p) => s + p[2], 0);
    const trilho = elemento('div', { classe: 'bi-trilho' });
    for (const [classe, , valor] of item.partes) {
      if (!valor) continue;
      const parte = elemento('span', { classe: `bi-barra-h ${classe}` });
      parte.style.width = `${(valor / (proporcional ? total : maximo)) * 100}%`;
      trilho.append(parte);
    }
    const linha = elemento('li', {
      classe: String(item.id) === String(selecionado) ? 'selecionado' : '',
      attrs: { tabindex: '0', title: aoClicar ? `${dicaClique} ${item.nome}` : '' }
    },
    elemento('span', { classe: 'bi-ranking-nome', texto: item.nome }),
    trilho,
    elemento('strong', { classe: 'bi-ranking-total', texto: item.total ?? num(total) }));
    linha.addEventListener('mousemove', (e) => mostrarDica(e, [
      elemento('div', { classe: 'bi-dica-titulo', texto: item.nome }),
      ...item.partes.map(([classe, rotulo, valor]) => linhaDica(classe, rotulo, num(valor)))]));
    linha.addEventListener('mouseleave', esconderDica);
    if (aoClicar) {
      linha.addEventListener('click', () => aoClicar(item.id));
      linha.addEventListener('keydown', (e) => { if (e.key === 'Enter') aoClicar(item.id); });
    }
    return linha;
  }));
}
