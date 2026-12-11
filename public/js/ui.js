// Utilitários de interface usados por todos os módulos.
// Monte HTML sempre por aqui (textContent), nunca com innerHTML e dados do banco.

// elemento('p', { classe: 'dica', texto: 'Olá' }, filho1, filho2)
export function elemento(tag, opcoes = {}, ...filhos) {
  const el = document.createElement(tag);
  const { classe, texto, attrs } = opcoes;

  if (classe) el.className = classe;
  if (texto != null) el.textContent = texto;
  for (const [nome, valor] of Object.entries(attrs ?? {})) {
    if (valor != null && valor !== false) el.setAttribute(nome, valor);
  }

  el.append(...filhos.filter((filho) => filho != null));
  return el;
}

// ---------- Datas ----------
// Datas do PostgreSQL (tipo date) chegam como "2026-11-10" ou como ISO.
// Os 10 primeiros caracteres já são o dia; comparar texto evita erro de fuso.
export function dataDoBanco(valor) {
  if (!valor) return null;
  const dia = String(valor).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(dia) ? dia : null;
}

export function hojeLocal(deslocamentoDias = 0) {
  const data = new Date();
  data.setDate(data.getDate() + deslocamentoDias);
  return [
    data.getFullYear(),
    String(data.getMonth() + 1).padStart(2, '0'),
    String(data.getDate()).padStart(2, '0')
  ].join('-');
}

export function formatarDia(valor) {
  const dia = dataDoBanco(valor);
  if (!dia) return 'Sem vencimento';
  const [ano, mes, d] = dia.split('-');
  return `${d}/${mes}/${ano}`;
}

export function formatarDataHora(valor) {
  if (!valor) return '';
  const data = new Date(valor);
  if (Number.isNaN(data.getTime())) return '';
  return data.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

// Situação do vencimento para escolher selo e cor.
export function situacaoPrazo(vencimento) {
  const dia = dataDoBanco(vencimento);
  if (!dia) return 'sem-data';
  const hoje = hojeLocal();
  if (dia < hoje) return 'atrasada';
  if (dia === hoje) return 'hoje';
  return 'futura';
}

// ---------- Avisos flutuantes ----------
// toast('Tarefa criada', { detalhe: '#12 Contrato', tipo: 'sucesso' })
// tipos: 'info' (padrão), 'sucesso', 'erro', 'urgente'
export function toast(titulo, { detalhe = '', tipo = 'info', duracao = 6000, aoClicar } = {}) {
  const area = document.querySelector('#avisos');
  if (!area) return;

  const fechar = elemento('button', {
    texto: '×',
    attrs: { type: 'button', 'aria-label': 'Fechar aviso' }
  });

  const corpo = elemento('div', {},
    elemento('strong', { texto: titulo }),
    detalhe ? elemento('span', { texto: detalhe }) : null
  );

  const aviso = elemento('div', {
    classe: `toast toast-${tipo}`,
    attrs: { role: tipo === 'urgente' || tipo === 'erro' ? 'alert' : 'status' }
  }, corpo, fechar);

  if (aoClicar) {
    corpo.style.cursor = 'pointer';
    corpo.addEventListener('click', () => { aoClicar(); aviso.remove(); });
  }

  fechar.addEventListener('click', () => aviso.remove());
  area.append(aviso);

  // Urgências ficam até a pessoa fechar.
  if (tipo !== 'urgente') setTimeout(() => aviso.remove(), duracao);
}

// ---------- Som de alerta ----------
// O navegador só libera áudio depois de um clique ou tecla do usuário na
// página. Tentamos ligar o som logo ao carregar e, se o navegador bloquear,
// a cada clique/tecla até conseguir. Enquanto estiver bloqueado, o topo
// mostra o botão "Ativar som" (ver app.js).
let contextoAudio = null;
const aoMudarSom = new Set();

function obterContexto() {
  if (!contextoAudio) {
    const Contexto = window.AudioContext || window.webkitAudioContext;
    if (!Contexto) return null;
    contextoAudio = new Contexto();
    contextoAudio.addEventListener('statechange', () => {
      for (const funcao of aoMudarSom) funcao(somLiberado());
    });
  }
  if (contextoAudio.state === 'suspended') contextoAudio.resume().catch(() => {});
  return contextoAudio;
}

// Contexto de áudio pronto para tocar (ou null se o navegador ainda bloqueia).
export function audioLiberado() {
  const contexto = obterContexto();
  return contexto?.state === 'running' ? contexto : null;
}

export function somLiberado() {
  return contextoAudio?.state === 'running';
}

// Chama funcao(liberado) sempre que o som for liberado ou bloqueado.
export function observarSom(funcao) {
  aoMudarSom.add(funcao);
  funcao(somLiberado());
}

export function liberarSom() {
  obterContexto();
}

for (const evento of ['pointerdown', 'keydown']) {
  document.addEventListener(evento, liberarSom, { capture: true });
}
obterContexto();

// Cada situação tem um som diferente, para dar para reconhecer sem olhar:
//   urgente  três sequências de dois tons (tarefa urgente chegou)
//   gestor   bipes rápidos e agudos repetidos (urgente parada há 2 min)
//   aviso    um "plim" curto (tarefa normal, resposta, reunião)
//   reuniao  três bipes iguais (reunião começa em 5 minutos)
const SONS = {
  urgente: { onda: 'square', volume: 0.18, notas: [
    [0, 988, 0.16], [0.18, 784, 0.22],
    [0.7, 988, 0.16], [0.88, 784, 0.22],
    [1.4, 988, 0.16], [1.58, 784, 0.22]
  ] },
  gestor: { onda: 'square', volume: 0.18, notas: [
    [0, 1175, 0.1], [0.14, 1175, 0.1], [0.28, 1175, 0.1],
    [0.8, 1175, 0.1], [0.94, 1175, 0.1], [1.08, 1175, 0.1]
  ] },
  aviso: { onda: 'sine', volume: 0.3, notas: [[0, 880, 0.12], [0.13, 1320, 0.25]] },
  reuniao: { onda: 'sine', volume: 0.4, notas: [[0, 1046, 0.22], [0.45, 1046, 0.22], [0.9, 1046, 0.22]] }
};

export function tocarAlerta(tipo = 'urgente') {
  const contexto = obterContexto();
  if (!contexto || contexto.state !== 'running') return false;

  const som = SONS[tipo] ?? SONS.urgente;
  const agora = contexto.currentTime + 0.02;

  for (const [inicio, frequencia, duracao] of som.notas) {
    const oscilador = contexto.createOscillator();
    const volume = contexto.createGain();
    oscilador.type = som.onda;
    oscilador.frequency.value = frequencia;
    volume.gain.setValueAtTime(0.0001, agora + inicio);
    volume.gain.exponentialRampToValueAtTime(som.volume, agora + inicio + 0.015);
    volume.gain.setValueAtTime(som.volume, agora + inicio + duracao - 0.03);
    volume.gain.exponentialRampToValueAtTime(0.0001, agora + inicio + duracao);
    oscilador.connect(volume).connect(contexto.destination);
    oscilador.start(agora + inicio);
    oscilador.stop(agora + inicio + duracao + 0.02);
  }
  return true;
}

// Pisca o título da aba do navegador até a pessoa voltar para ela.
// Ajuda quando o helpdesk está aberto atrás de outras janelas.
let tituloOriginal = null;
let piscando = null;

export function piscarTitulo(texto) {
  if (document.visibilityState === 'visible' && document.hasFocus()) return;
  tituloOriginal ??= document.title;
  clearInterval(piscando);
  let alterna = false;
  piscando = setInterval(() => {
    alterna = !alterna;
    document.title = alterna ? texto : tituloOriginal;
  }, 1000);
}

function pararDePiscar() {
  if (!piscando) return;
  clearInterval(piscando);
  piscando = null;
  document.title = tituloOriginal;
}
window.addEventListener('focus', pararDePiscar);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') pararDePiscar();
});

// ---------- Rótulos de status e prioridade ----------
const ROTULOS_STATUS = {
  PENDENTE: 'Pendente',
  EM_ANDAMENTO: 'Em andamento',
  CONCLUIDA: 'Concluída',
  CANCELADA: 'Cancelada',
  ENCAMINHADA: 'Encaminhada'
};

export function rotuloStatus(status) {
  return ROTULOS_STATUS[status] ?? status ?? '';
}

// Selo com a cor fixa de cada estado (ver variáveis em base.css).
export function seloStatus(status) {
  const classe = {
    PENDENTE: 'selo-neutro',
    EM_ANDAMENTO: 'selo-hoje',
    CONCLUIDA: 'selo-concluida',
    CANCELADA: 'selo-cancelada',
    ENCAMINHADA: 'selo-neutro'
  }[status] ?? 'selo-neutro';
  return elemento('span', { classe: `selo ${classe}`, texto: rotuloStatus(status) });
}

export function seloUrgente() {
  return elemento('span', { classe: 'selo selo-urgente', texto: 'Urgente' });
}

export function formatarTamanho(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

// Domingo que fecha a semana corrente (no domingo, o da semana seguinte),
// no mesmo formato do banco.
export function fimDaSemana() {
  return hojeLocal(7 - new Date().getDay());
}

export function somarDias(diaTexto, dias) {
  const [ano, mes, dia] = diaTexto.split('-').map(Number);
  const data = new Date(ano, mes - 1, dia + dias);
  return [
    data.getFullYear(),
    String(data.getMonth() + 1).padStart(2, '0'),
    String(data.getDate()).padStart(2, '0')
  ].join('-');
}
