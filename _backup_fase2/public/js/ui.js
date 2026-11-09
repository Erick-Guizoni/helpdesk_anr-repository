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
// O navegador só libera áudio depois de um clique ou tecla do usuário na página.
// Criamos o contexto de áudio no primeiro clique e reaproveitamos depois.
let contextoAudio = null;

function liberarAudio() {
  if (contextoAudio) return;
  const Contexto = window.AudioContext || window.webkitAudioContext;
  if (Contexto) contextoAudio = new Contexto();
}

document.addEventListener('pointerdown', liberarAudio, { once: true });
document.addEventListener('keydown', liberarAudio, { once: true });

// Dois bipes curtos. Sem som se o usuário ainda não interagiu com a página.
export function tocarAlerta() {
  if (!contextoAudio) return;
  const agora = contextoAudio.currentTime;

  for (const inicio of [0, 0.22]) {
    const oscilador = contextoAudio.createOscillator();
    const volume = contextoAudio.createGain();
    oscilador.type = 'sine';
    oscilador.frequency.value = 880;
    volume.gain.setValueAtTime(0.0001, agora + inicio);
    volume.gain.exponentialRampToValueAtTime(0.25, agora + inicio + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, agora + inicio + 0.16);
    oscilador.connect(volume).connect(contextoAudio.destination);
    oscilador.start(agora + inicio);
    oscilador.stop(agora + inicio + 0.18);
  }
}
