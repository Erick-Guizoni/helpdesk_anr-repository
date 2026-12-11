// Aba Treinamentos: central de vídeos, PDFs, apresentações e imagens, com
// visual de galeria (estilo YouTube). Todos assistem; gestores e
// administradores publicam, editam e removem. O primeiro item é sempre o
// Guia do Helpdesk (public/js/tutorial-sistema.js).

import { requisitar, usuarioDestaAba } from '/js/api.js';
import { elemento, formatarTamanho, toast } from '/js/ui.js';
import { GUIA, GUIA_TITULO, GUIA_DESCRICAO } from '/js/tutorial-sistema.js';

const ACEITOS = '.mp4,.m4v,.webm,.ogv,.mov,.pdf,.pptx,.ppt,.ppsx,.odp,.png,.jpg,.jpeg,.webp';
const ROTULO_TIPO = { video: 'Vídeo', pdf: 'PDF', slides: 'Apresentação', imagem: 'Imagem', guia: 'Guia' };
const SVG = 'http://www.w3.org/2000/svg';

// Ícones desenhados com traço (mesmo estilo das abas).
const ICONES = {
  video: 'M8 5.5v13l11-6.5z',
  pdf: 'M7 3h7l5 5v13H7zM14 3v5h5M9.5 13h5M9.5 16.5h5',
  slides: 'M3.5 5h17v11h-17zM12 16v4M8.5 20h7M7.5 9h5M7.5 12h8',
  imagem: 'M3.5 5h17v14h-17zM3.5 16l5-5 4 4 3-3 5 5M15.5 9.2v.01',
  guia: 'M4 5.5c2.7-1 5.3-1 8 .8 2.7-1.8 5.3-1.8 8-.8V19c-2.7-1-5.3-1-8 .8-2.7-1.8-5.3-1.8-8-.8zM12 6.3v13.5'
};

function icone(tipo, classe = 'trn-icone') {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', classe);
  svg.setAttribute('aria-hidden', 'true');
  const caminho = document.createElementNS(SVG, 'path');
  caminho.setAttribute('d', ICONES[tipo] ?? ICONES.pdf);
  svg.append(caminho);
  return svg;
}

// ---------------------------------------------------------------- formatos
function iniciais(nome) {
  return String(nome || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
}

function duracao(segundos) {
  const s = Math.round(Number(segundos) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const resto = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${resto}` : `${m}:${resto}`;
}

function haQuanto(iso) {
  if (!iso) return '';
  const segundos = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  const passos = [[31536000, 'ano', 'anos'], [2592000, 'mês', 'meses'], [604800, 'semana', 'semanas'],
    [86400, 'dia', 'dias'], [3600, 'hora', 'horas'], [60, 'minuto', 'minutos']];
  for (const [tamanho, um, varios] of passos) {
    const n = Math.floor(segundos / tamanho);
    if (n >= 1) return `há ${n} ${n === 1 ? um : varios}`;
  }
  return 'agora mesmo';
}

function visualizacoes(n) {
  if (n == null) return '';
  return n === 1 ? '1 pessoa viu' : `${Number(n).toLocaleString('pt-BR')} pessoas viram`;
}

// Texto com links clicáveis (sem HTML).
function textoComLinks(texto) {
  const partes = [];
  const regex = /https?:\/\/[^\s<>"]+/g;
  let inicio = 0;
  for (const achado of String(texto).matchAll(regex)) {
    if (achado.index > inicio) partes.push(texto.slice(inicio, achado.index));
    partes.push(elemento('a', { texto: achado[0], attrs: { href: achado[0], target: '_blank', rel: 'noopener noreferrer' } }));
    inicio = achado.index + achado[0].length;
  }
  if (inicio < texto.length) partes.push(texto.slice(inicio));
  return partes;
}

const urlArquivo = (item, baixar = false) => `/api/treinamentos/arquivo/${encodeURIComponent(item.codigo)}${baixar ? '?baixar=1' : ''}`;
const urlCapa = (item) => `/api/treinamentos/capa/${encodeURIComponent(item.capa_codigo)}`;

// O guia é um item fixo, sem arquivo.
const ITEM_GUIA = {
  id: 'guia', tipo: 'guia', titulo: GUIA_TITULO, descricao: GUIA_DESCRICAO,
  categoria: 'Guia do sistema', autor: 'TI ANR', fixo: true
};

// ------------------------------------------------------------------- capas
// A lateral "Outros treinamentos" fica presa logo abaixo das abas; a altura das
// abas muda conforme a largura (quebram em 2 linhas), por isso é medida.
function ajustarLateral() {
  const nav = document.querySelector('.navegacao') ?? document.querySelector('.topo');
  const topo = Math.round((nav?.getBoundingClientRect().bottom ?? 0) + 12);
  document.documentElement.style.setProperty('--trn-topo', `${topo}px`);
}
window.addEventListener('resize', ajustarLateral);

function capa(item, { pequena = false } = {}) {
  const caixa = elemento('div', { classe: `trn-capa trn-capa-${item.tipo}${pequena ? ' pequena' : ''}` });
  if (item.capa_codigo) {
    caixa.append(elemento('img', { attrs: { src: urlCapa(item), alt: '', loading: 'lazy', decoding: 'async' } }));
  } else if (item.tipo === 'imagem' && item.codigo) {
    caixa.append(elemento('img', { attrs: { src: urlArquivo(item), alt: '', loading: 'lazy', decoding: 'async' } }));
  } else {
    caixa.append(elemento('div', { classe: 'trn-capa-arte' },
      icone(item.tipo, 'trn-capa-icone'),
      pequena ? null : elemento('span', { classe: 'trn-capa-titulo', texto: item.titulo })));
  }
  let selo = null;
  if (item.tipo === 'video' && item.duracao_seg) selo = duracao(item.duracao_seg);
  else if (item.tipo === 'pdf' && item.paginas) selo = `${item.paginas} pág${item.paginas === 1 ? '' : 's'}.`;
  else if (item.tipo === 'guia') selo = `${GUIA.length} capítulos`;
  else selo = ROTULO_TIPO[item.tipo];
  if (selo) caixa.append(elemento('span', { classe: 'trn-capa-selo', texto: selo }));
  if (item.visto) {
    caixa.append(elemento('span', { classe: 'trn-capa-visto', texto: 'Visto' }),
      elemento('span', { classe: 'trn-capa-barra', attrs: { 'aria-hidden': 'true' } }));
  }
  return caixa;
}

// ---------------------------------------------------------------- módulo
export async function carregarTreinamentos(conteudo) {
  let itens = [];
  let podeGerenciar = false;
  let busca = '';
  let chip = 'tudo';
  let aberto = null;

  async function buscarLista() {
    const dados = await requisitar('/api/treinamentos');
    itens = dados.treinamentos;
    podeGerenciar = dados.pode_gerenciar;
  }

  const todos = () => [ITEM_GUIA, ...itens];

  function filtrados() {
    const termo = busca.trim().toLowerCase();
    return todos().filter((item) => {
      if (chip === 'naovistos' && (item.visto || item.fixo)) return false;
      if (chip !== 'tudo' && chip !== 'naovistos' && item.categoria !== chip) return false;
      if (!termo) return true;
      return [item.titulo, item.descricao, item.categoria, item.autor, ROTULO_TIPO[item.tipo]]
        .some((v) => String(v ?? '').toLowerCase().includes(termo));
    });
  }

  // ------------------------------------------------------------- galeria
  function desenharGaleria() {
    aberto = null;
    const categorias = [...new Set(todos().map((i) => i.categoria))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const campoBusca = elemento('input', {
      classe: 'trn-busca-campo',
      attrs: { type: 'search', placeholder: 'Pesquisar treinamentos', 'aria-label': 'Pesquisar treinamentos', value: busca }
    });
    const grade = elemento('div', { classe: 'trn-grade' });
    const contagem = elemento('p', { classe: 'trn-contagem', attrs: { 'aria-live': 'polite' } });

    function desenharGrade() {
      const lista = filtrados();
      contagem.textContent = lista.length === 1 ? '1 item' : `${lista.length} itens`;
      grade.replaceChildren(...(lista.length ? lista.map(cartao) : [
        elemento('div', { classe: 'trn-vazio' },
          icone('video', 'trn-vazio-icone'),
          elemento('p', { texto: busca ? 'Nada encontrado com essa pesquisa.' : 'Nenhum treinamento nesta categoria ainda.' }))
      ]));
    }

    campoBusca.addEventListener('input', () => { busca = campoBusca.value; desenharGrade(); });

    const chips = elemento('div', { classe: 'trn-chips', attrs: { role: 'toolbar', 'aria-label': 'Categorias' } },
      ...[['tudo', 'Tudo'], ['naovistos', 'Não vistos'], ...categorias.map((c) => [c, c])].map(([valor, rotulo]) => {
        const botao = elemento('button', {
          classe: `trn-chip${chip === valor ? ' ativo' : ''}`, texto: rotulo,
          attrs: { type: 'button', 'aria-pressed': String(chip === valor) }
        });
        botao.addEventListener('click', () => {
          chip = valor;
          chips.querySelectorAll('.trn-chip').forEach((b) => {
            const ativo = b === botao;
            b.classList.toggle('ativo', ativo);
            b.setAttribute('aria-pressed', String(ativo));
          });
          desenharGrade();
        });
        return botao;
      }));

    const publicar = podeGerenciar
      ? elemento('button', { classe: 'botao botao-principal trn-publicar', texto: '+ Publicar', attrs: { type: 'button' } })
      : null;
    publicar?.addEventListener('click', () => abrirFormulario(null));

    conteudo.replaceChildren(elemento('section', { classe: 'trn-pagina' },
      elemento('header', { classe: 'trn-topo' },
        elemento('div', {},
          elemento('h1', { texto: 'Treinamentos' }),
          elemento('p', { classe: 'trn-subtitulo', texto: 'Vídeos, apresentações e documentos para usar bem o helpdesk e os processos da ANR.' })),
        elemento('div', { classe: 'trn-topo-acoes' },
          elemento('label', { classe: 'trn-busca' },
            elemento('span', { classe: 'trn-busca-lupa', attrs: { 'aria-hidden': 'true' } }), campoBusca),
          publicar)),
      chips,
      contagem,
      grade));
    desenharGrade();
  }

  function cartao(item) {
    const card = elemento('article', {
      classe: 'trn-card',
      attrs: { tabindex: '0', role: 'link', 'aria-label': `${item.titulo} — ${ROTULO_TIPO[item.tipo]}` }
    },
    capa(item),
    elemento('div', { classe: 'trn-card-info' },
      elemento('span', { classe: `trn-avatar${item.fixo ? ' fixo' : ''}`, texto: item.fixo ? 'TI' : iniciais(item.autor), attrs: { 'aria-hidden': 'true' } }),
      elemento('div', { classe: 'trn-card-textos' },
        elemento('h3', { texto: item.titulo }),
        elemento('p', { classe: 'trn-meta', texto: [item.autor, item.categoria].filter(Boolean).join(' · ') }),
        elemento('p', { classe: 'trn-meta', texto: item.fixo ? 'Fixo · sempre atualizado' : [visualizacoes(item.pessoas_viram), haQuanto(item.criado_em)].filter(Boolean).join(' · ') }))));
    card.addEventListener('click', () => abrir(item.id));
    card.addEventListener('keydown', (evento) => {
      if (evento.key === 'Enter' || evento.key === ' ') { evento.preventDefault(); abrir(item.id); }
    });
    return card;
  }

  // ------------------------------------------------------------ assistir
  function abrir(id) {
    const item = todos().find((i) => String(i.id) === String(id));
    if (!item) { desenharGaleria(); return; }
    aberto = item.id;
    window.scrollTo({ top: 0 });

    if (!item.fixo && !item.visto) {
      item.visto = true;
      item.pessoas_viram = (item.pessoas_viram ?? 0) + 1;
      requisitar(`/api/treinamentos/${item.id}/visto`, { method: 'POST' }).catch(() => {});
    }

    const voltar = elemento('button', { classe: 'trn-voltar', texto: '‹ Treinamentos', attrs: { type: 'button' } });
    voltar.addEventListener('click', desenharGaleria);

    const acoes = elemento('div', { classe: 'trn-acoes' });
    if (!item.fixo) {
      acoes.append(elemento('a', { classe: 'botao', texto: 'Baixar', attrs: { href: urlArquivo(item, true), download: item.nome_original ?? '' } }));
    }
    if (podeGerenciar && !item.fixo) {
      const editar = elemento('button', { classe: 'botao', texto: 'Editar', attrs: { type: 'button' } });
      editar.addEventListener('click', () => abrirFormulario(item));
      const remover = elemento('button', { classe: 'botao botao-perigo', texto: 'Remover', attrs: { type: 'button' } });
      remover.addEventListener('click', () => removerItem(item));
      acoes.append(editar, remover);
    }

    const proximos = todos().filter((i) => i.id !== item.id);

    conteudo.replaceChildren(elemento('section', { classe: 'trn-pagina trn-assistir' },
      voltar,
      elemento('div', { classe: 'trn-assistir-grade' },
        elemento('div', { classe: 'trn-assistir-principal' },
          player(item),
          elemento('h1', { classe: 'trn-assistir-titulo', texto: item.titulo }),
          elemento('div', { classe: 'trn-assistir-linha' },
            elemento('div', { classe: 'trn-autor' },
              elemento('span', { classe: `trn-avatar${item.fixo ? ' fixo' : ''}`, texto: item.fixo ? 'TI' : iniciais(item.autor), attrs: { 'aria-hidden': 'true' } }),
              elemento('div', {},
                elemento('strong', { texto: item.autor ?? '—' }),
                elemento('small', { texto: item.categoria }))),
            acoes),
          elemento('div', { classe: 'trn-descricao' },
            elemento('p', { classe: 'trn-descricao-meta', texto: item.fixo
              ? 'Guia do sistema · atualizado junto com o helpdesk'
              : [visualizacoes(item.pessoas_viram),
                new Date(item.criado_em).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' }),
                ROTULO_TIPO[item.tipo],
                item.tamanho_bytes ? formatarTamanho(Number(item.tamanho_bytes)) : null].filter(Boolean).join(' · ') }),
            item.descricao
              ? elemento('p', { classe: 'trn-descricao-texto' }, ...textoComLinks(item.descricao))
              : elemento('p', { classe: 'trn-descricao-texto vazia', texto: 'Sem descrição.' }))),
        elemento('aside', { classe: 'trn-lateral', attrs: { 'aria-label': 'Outros treinamentos' } },
          elemento('h2', { texto: `Outros treinamentos (${proximos.length})` }),
          elemento('div', { classe: 'trn-lateral-lista' }, ...proximos.map((p) => {
            const linha = elemento('button', { classe: 'trn-proximo', attrs: { type: 'button' } },
              capa(p, { pequena: true }),
              elemento('span', { classe: 'trn-proximo-textos' },
                elemento('strong', { texto: p.titulo }),
                elemento('small', { texto: p.autor ?? '' }),
                elemento('small', { texto: p.fixo ? p.categoria : [visualizacoes(p.pessoas_viram), haQuanto(p.criado_em)].filter(Boolean).join(' · ') })));
            linha.addEventListener('click', () => abrir(p.id));
            return linha;
          }))))));
    ajustarLateral();
  }

  function player(item) {
    if (item.tipo === 'guia') return guia();
    if (item.tipo === 'video') {
      return elemento('div', { classe: 'trn-player' },
        elemento('video', { attrs: { src: urlArquivo(item), controls: '', preload: 'metadata', playsinline: '' } }));
    }
    if (item.tipo === 'pdf') {
      return elemento('div', { classe: 'trn-player trn-player-pdf' },
        elemento('iframe', { attrs: { src: `${urlArquivo(item)}#view=FitH`, title: item.titulo } }));
    }
    if (item.tipo === 'imagem') {
      return elemento('div', { classe: 'trn-player trn-player-imagem' },
        elemento('img', { attrs: { src: urlArquivo(item), alt: item.titulo } }));
    }
    // Apresentação (PowerPoint): o navegador não abre; só baixar.
    return elemento('div', { classe: 'trn-player trn-player-slides' },
      icone('slides', 'trn-slides-icone'),
      elemento('strong', { texto: item.nome_original }),
      elemento('p', { texto: 'Apresentações do PowerPoint abrem no computador. Baixe para assistir.' }),
      elemento('a', { classe: 'botao botao-principal', texto: 'Baixar apresentação', attrs: { href: urlArquivo(item, true), download: item.nome_original } }));
  }

  // ------------------------------------------------------------- guia
  function guia() {
    const indice = elemento('nav', { classe: 'trn-guia-indice', attrs: { 'aria-label': 'Capítulos do guia' } },
      ...GUIA.map((secao, i) => {
        const link = elemento('a', { attrs: { href: `#guia-${secao.id}` } },
          elemento('span', { classe: 'trn-guia-num', texto: String(i + 1) }), secao.titulo);
        link.addEventListener('click', (evento) => {
          evento.preventDefault();
          document.getElementById(`guia-${secao.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        return link;
      }));
    return elemento('div', { classe: 'trn-guia' },
      elemento('div', { classe: 'trn-guia-capa' },
        icone('guia', 'trn-guia-capa-icone'),
        elemento('div', {},
          elemento('strong', { texto: GUIA_TITULO }),
          elemento('p', { texto: 'Escolha um capítulo ou role a página. Cada etapa mostra para quem vale.' }))),
      indice,
      ...GUIA.map((secao, i) => elemento('section', { classe: 'trn-guia-secao', attrs: { id: `guia-${secao.id}` } },
        elemento('header', {},
          elemento('span', { classe: 'trn-guia-num grande', texto: String(i + 1) }),
          elemento('div', {},
            elemento('h2', { texto: secao.titulo }),
            elemento('p', { texto: secao.resumo })),
          elemento('span', { classe: `trn-guia-para para-${secao.para.toLowerCase()}`, texto: secao.para })),
        elemento('ol', { classe: 'trn-guia-passos' },
          ...secao.passos.map(([titulo, texto]) => elemento('li', {},
            elemento('strong', { texto: titulo }),
            elemento('p', { texto })))),
        secao.dicas?.length
          ? elemento('div', { classe: 'trn-guia-dicas' },
            elemento('strong', { texto: 'Dicas' }),
            elemento('ul', {}, ...secao.dicas.map((d) => elemento('li', { texto: d }))))
          : null)));
  }

  // ----------------------------------------------------------- remover
  async function removerItem(item) {
    if (!confirm(`Remover "${item.titulo}"?\n\nO arquivo é apagado do servidor e some para todos.`)) return;
    try {
      await requisitar(`/api/treinamentos/${item.id}`, { method: 'DELETE' });
      toast('Treinamento removido.', { tipo: 'sucesso' });
      await buscarLista();
      desenharGaleria();
    } catch (erro) {
      toast(erro.message, { tipo: 'erro' });
    }
  }

  // --------------------------------------------------- publicar / editar
  function abrirFormulario(item) {
    const editando = Boolean(item);
    let arquivo = null;
    let capaBlob = null;        // capa escolhida ou gerada
    let capaManual = false;
    let medidas = { duracao: null, paginas: null };
    let envio = null;           // XHR em andamento

    const entradaArquivo = elemento('input', { attrs: { type: 'file', accept: ACEITOS, hidden: '' } });
    const nomeArquivo = elemento('span', { classe: 'trn-arquivo-nome', texto: editando ? item.nome_original : 'Nenhum arquivo escolhido' });
    const detalheArquivo = elemento('small', {
      texto: editando
        ? `${ROTULO_TIPO[item.tipo]} · ${formatarTamanho(Number(item.tamanho_bytes))} · escolha outro para trocar`
        : 'Vídeo (MP4, WebM, MOV), PDF, PowerPoint ou imagem · até 1 GB'
    });
    const zona = elemento('label', { classe: 'trn-zona' },
      entradaArquivo,
      icone(editando ? item.tipo : 'video', 'trn-zona-icone'),
      elemento('span', { classe: 'trn-zona-textos' },
        nomeArquivo, detalheArquivo,
        elemento('span', { classe: 'trn-zona-acao', texto: editando ? 'Trocar arquivo' : 'Escolher arquivo ou arrastar aqui' })));

    const titulo = elemento('input', { attrs: { required: '', maxlength: '150', placeholder: 'Ex.: Como criar uma tarefa' } });
    const categoria = elemento('input', { attrs: { maxlength: '60', list: 'trn-categorias', placeholder: 'Ex.: Helpdesk, Financeiro, Integração' } });
    const listaCategorias = elemento('datalist', { attrs: { id: 'trn-categorias' } },
      ...[...new Set(itens.map((i) => i.categoria))].map((c) => elemento('option', { attrs: { value: c } })));
    const descricao = elemento('textarea', { attrs: { rows: '5', maxlength: '5000', placeholder: 'Sobre o que é, para quem serve, links úteis...' } });
    titulo.value = item?.titulo ?? '';
    categoria.value = item?.categoria ?? '';
    descricao.value = item?.descricao ?? '';

    const capaPrevia = elemento('div', { classe: 'trn-capa-previa' });
    const capaInfo = elemento('small', { classe: 'trn-capa-info' });
    const entradaCapa = elemento('input', { attrs: { type: 'file', accept: '.png,.jpg,.jpeg,.webp', hidden: '' } });
    const botaoCapa = elemento('label', { classe: 'botao botao-pequeno' }, entradaCapa, 'Escolher imagem de capa');

    function mostrarCapa() {
      capaPrevia.replaceChildren();
      if (capaBlob) {
        const url = URL.createObjectURL(capaBlob);
        const img = elemento('img', { attrs: { src: url, alt: 'Prévia da capa' } });
        img.addEventListener('load', () => URL.revokeObjectURL(url), { once: true });
        capaPrevia.append(img);
        capaInfo.textContent = capaManual ? 'Capa escolhida por você.' : 'Capa gerada a partir do arquivo.';
      } else if (editando && item.capa_codigo) {
        capaPrevia.append(elemento('img', { attrs: { src: urlCapa(item), alt: 'Capa atual' } }));
        capaInfo.textContent = 'Capa atual.';
      } else {
        capaPrevia.append(icone(arquivo ? tipoDoArquivo(arquivo) : (item?.tipo ?? 'video'), 'trn-capa-icone'));
        capaInfo.textContent = 'Sem capa: o card mostra o ícone do tipo. Vídeos e PDFs ganham capa sozinhos.';
      }
    }

    const barra = elemento('div', { classe: 'trn-progresso', attrs: { hidden: '' } },
      elemento('div', { classe: 'trn-progresso-trilho' }, elemento('span', { classe: 'trn-progresso-barra' })),
      elemento('small', { classe: 'trn-progresso-texto' }));
    const erro = elemento('p', { classe: 'trn-erro', attrs: { role: 'alert', hidden: '' } });
    const cancelar = elemento('button', { classe: 'botao', texto: 'Cancelar', attrs: { type: 'button' } });
    const salvar = elemento('button', { classe: 'botao botao-principal', texto: editando ? 'Salvar' : 'Publicar', attrs: { type: 'submit' } });

    const form = elemento('form', { classe: 'trn-form' },
      elemento('header', { classe: 'trn-form-topo' },
        elemento('h2', { texto: editando ? 'Editar treinamento' : 'Publicar treinamento' })),
      zona,
      elemento('label', {}, elemento('span', { texto: 'Título' }), titulo),
      elemento('label', {}, elemento('span', { texto: 'Categoria' }), categoria, listaCategorias),
      elemento('label', {}, elemento('span', { texto: 'Descrição' }), descricao),
      elemento('div', { classe: 'trn-form-capa' },
        capaPrevia,
        elemento('div', {}, elemento('strong', { texto: 'Capa' }), capaInfo, botaoCapa)),
      barra,
      erro,
      elemento('div', { classe: 'modal-acoes' }, cancelar, salvar));

    const dialog = elemento('dialog', { classe: 'trn-modal', attrs: { 'aria-label': editando ? 'Editar treinamento' : 'Publicar treinamento' } }, form);
    document.body.append(dialog);
    dialog.addEventListener('close', () => { envio?.abort(); dialog.remove(); });
    dialog.addEventListener('cancel', (evento) => { if (envio) evento.preventDefault(); });
    cancelar.addEventListener('click', () => {
      if (envio) { envio.abort(); return; }
      dialog.close();
    });

    async function escolherArquivo(novo) {
      if (!novo) return;
      arquivo = novo;
      nomeArquivo.textContent = novo.name;
      detalheArquivo.textContent = `${ROTULO_TIPO[tipoDoArquivo(novo)] ?? 'Arquivo'} · ${formatarTamanho(novo.size)}`;
      zona.querySelector('.trn-zona-icone').replaceWith(icone(tipoDoArquivo(novo), 'trn-zona-icone'));
      if (!titulo.value.trim()) titulo.value = novo.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 150);
      medidas = { duracao: null, paginas: null };
      if (!capaManual) { capaBlob = null; mostrarCapa(); }
      capaInfo.textContent = 'Lendo o arquivo...';
      const lido = await lerArquivo(novo).catch((falha) => {
        console.warn('Não foi possível ler o arquivo para gerar a capa:', falha);
        return {};
      });
      if (arquivo !== novo) return;  // trocou de arquivo no meio
      medidas = { duracao: lido.duracao ?? null, paginas: lido.paginas ?? null };
      if (!capaManual && lido.capa) capaBlob = lido.capa;
      mostrarCapa();
    }

    entradaArquivo.addEventListener('change', () => escolherArquivo(entradaArquivo.files[0]));
    zona.addEventListener('dragover', (evento) => { evento.preventDefault(); zona.classList.add('arrastando'); });
    zona.addEventListener('dragleave', () => zona.classList.remove('arrastando'));
    zona.addEventListener('drop', (evento) => {
      evento.preventDefault();
      zona.classList.remove('arrastando');
      escolherArquivo(evento.dataTransfer.files[0]);
    });
    entradaCapa.addEventListener('change', () => {
      const imagem = entradaCapa.files[0];
      if (!imagem) return;
      if (imagem.size > 5 * 1024 * 1024) { mostrarErro('A capa passa de 5 MB.'); return; }
      capaBlob = imagem;
      capaManual = true;
      mostrarCapa();
    });

    function mostrarErro(texto) {
      erro.textContent = texto;
      erro.hidden = !texto;
    }

    function progresso(enviados, total) {
      barra.hidden = false;
      const pct = total ? Math.min(100, Math.round((enviados / total) * 100)) : 0;
      barra.querySelector('.trn-progresso-barra').style.width = `${pct}%`;
      barra.querySelector('.trn-progresso-texto').textContent =
        pct >= 100 ? 'Finalizando...' : `Enviando ${pct}% (${formatarTamanho(enviados)} de ${formatarTamanho(total)})`;
    }

    form.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      mostrarErro('');
      if (!editando && !arquivo) { mostrarErro('Escolha o arquivo do treinamento.'); return; }
      if (arquivo && arquivo.size > 1024 * 1024 * 1024) { mostrarErro('O arquivo passa de 1 GB.'); return; }
      if (arquivo && !tipoDoArquivo(arquivo)) { mostrarErro('Tipo de arquivo não aceito.'); return; }
      if (titulo.value.trim().length < 3) { mostrarErro('Dê um título com pelo menos 3 letras.'); titulo.focus(); return; }

      const corpo = { titulo: titulo.value.trim(), categoria: categoria.value.trim() || 'Geral', descricao: descricao.value.trim() };
      salvar.disabled = true;
      form.classList.add('enviando');
      let criadoId = null;
      try {
        let id = item?.id;
        if (editando) {
          await requisitar(`/api/treinamentos/${id}`, { method: 'PATCH', body: JSON.stringify(corpo) });
        } else {
          const dados = await requisitar('/api/treinamentos', { method: 'POST', body: JSON.stringify(corpo) });
          id = criadoId = dados.treinamento.id;
        }
        if (arquivo) {
          const pedido = enviarBytes(`/api/treinamentos/${id}/arquivo`, arquivo, {
            'X-Nome-Arquivo': encodeURIComponent(arquivo.name),
            'X-Tipo-Arquivo': arquivo.type || 'application/octet-stream',
            ...(medidas.duracao ? { 'X-Duracao': String(Math.round(medidas.duracao)) } : {}),
            ...(medidas.paginas ? { 'X-Paginas': String(medidas.paginas) } : {})
          }, progresso);
          envio = pedido.xhr;
          cancelar.textContent = 'Cancelar envio';
          await pedido.promessa;
          envio = null;
        }
        if (capaBlob) {
          await enviarBytes(`/api/treinamentos/${id}/capa`, capaBlob, {
            'X-Nome-Arquivo': 'capa', 'X-Tipo-Arquivo': capaBlob.type || 'image/jpeg'
          }).promessa;
        }
        criadoId = null;
        dialog.close();
        toast(editando ? 'Treinamento atualizado.' : 'Treinamento publicado.', { tipo: 'sucesso' });
        await buscarLista();
        if (editando) abrir(id); else desenharGaleria();
      } catch (falha) {
        envio = null;
        // Registro novo sem arquivo não fica pela metade.
        if (criadoId) requisitar(`/api/treinamentos/${criadoId}`, { method: 'DELETE' }).catch(() => {});
        mostrarErro(falha.message);
        barra.hidden = true;
        cancelar.textContent = 'Cancelar';
        salvar.disabled = false;
        form.classList.remove('enviando');
      }
    });

    mostrarCapa();
    dialog.showModal();
    titulo.focus();
  }

  await buscarLista();
  desenharGaleria();
}

// ------------------------------------------------------------ utilidades
function tipoDoArquivo(arquivo) {
  const extensao = arquivo.name.split('.').pop().toLowerCase();
  if (['mp4', 'm4v', 'webm', 'ogv', 'mov'].includes(extensao)) return 'video';
  if (extensao === 'pdf') return 'pdf';
  if (['pptx', 'ppt', 'ppsx', 'odp'].includes(extensao)) return 'slides';
  if (['png', 'jpg', 'jpeg', 'webp'].includes(extensao)) return 'imagem';
  return null;
}

// Envia bytes com barra de progresso (fetch não informa o progresso do envio).
function enviarBytes(url, dados, cabecalhos, aoProgredir) {
  const xhr = new XMLHttpRequest();
  const promessa = new Promise((resolve, reject) => {
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    const usuario = usuarioDestaAba();
    if (usuario) xhr.setRequestHeader('X-Helpdesk-Usuario', usuario);
    for (const [nome, valor] of Object.entries(cabecalhos)) xhr.setRequestHeader(nome, valor);
    if (aoProgredir) xhr.upload.addEventListener('progress', (e) => aoProgredir(e.loaded, e.total || dados.size));
    xhr.addEventListener('load', () => {
      let resposta = {};
      try { resposta = JSON.parse(xhr.responseText); } catch { /* resposta do IIS em HTML */ }
      if (xhr.status === 401) { window.location.replace('/login'); return reject(new Error('Sessão encerrada.')); }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(resposta);
      if (xhr.status === 413 && !resposta.erro) {
        return reject(new Error('O servidor recusou o arquivo por ser grande demais (limite do IIS).'));
      }
      reject(new Error(resposta.erro || `Não foi possível enviar (erro ${xhr.status}).`));
    });
    xhr.addEventListener('error', () => reject(new Error('A conexão caiu durante o envio.')));
    xhr.addEventListener('abort', () => reject(new Error('Envio cancelado.')));
    xhr.send(dados);
  });
  return { xhr, promessa };
}

// Lê duração/páginas e gera a capa (quadro do vídeo ou 1ª página do PDF).
async function lerArquivo(arquivo) {
  const tipo = tipoDoArquivo(arquivo);
  if (tipo === 'video') return lerVideo(arquivo);
  if (tipo === 'pdf') return lerPdf(arquivo);
  return {};
}

function capaDoCanvas(origem, largura, altura) {
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#111827';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // Encaixa sem cortar (letterbox), centralizado.
  const escala = Math.min(canvas.width / largura, canvas.height / altura);
  const w = largura * escala;
  const h = altura * escala;
  ctx.drawImage(origem, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
}

function lerVideo(arquivo) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(arquivo);
    const video = document.createElement('video');
    let terminou = false;
    const fim = (resultado) => {
      if (terminou) return;
      terminou = true;
      URL.revokeObjectURL(url);
      video.removeAttribute('src');
      resolve(resultado);
    };
    const tempo = setTimeout(() => fim({}), 15000);
    video.muted = true;
    video.preload = 'metadata';
    video.addEventListener('loadedmetadata', () => {
      const alvo = Number.isFinite(video.duration) ? Math.min(Math.max(1, video.duration * 0.1), video.duration - 0.1) : 1;
      video.currentTime = Math.max(0, alvo);
    });
    video.addEventListener('seeked', async () => {
      clearTimeout(tempo);
      const capa = video.videoWidth ? await capaDoCanvas(video, video.videoWidth, video.videoHeight) : null;
      fim({ duracao: Number.isFinite(video.duration) ? video.duration : null, capa });
    });
    video.addEventListener('error', () => { clearTimeout(tempo); fim({}); });
    video.src = url;
  });
}

async function lerPdf(arquivo) {
  const pdfjs = await import('/vendor/pdfjs/pdf.min.js');
  pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.js';
  const tarefa = pdfjs.getDocument({ data: new Uint8Array(await arquivo.arrayBuffer()), isEvalSupported: false });
  const documento = await tarefa.promise;
  try {
    const pagina = await documento.getPage(1);
    const base = pagina.getViewport({ scale: 1 });
    const viewport = pagina.getViewport({ scale: Math.min(2, 1280 / base.width) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await pagina.render({ canvasContext: ctx, canvas, viewport }).promise;
    return { paginas: documento.numPages, capa: await capaDoCanvas(canvas, canvas.width, canvas.height) };
  } finally {
    tarefa.destroy();
  }
}
