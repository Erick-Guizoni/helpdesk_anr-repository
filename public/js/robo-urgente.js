// Robô-trator das urgências.
//
// Enquanto existir uma tarefa URGENTE minha que ninguém começou a atender
// (nenhum responsável clicou em "Iniciar atendimento"), a cada 45 segundos
// um trator entra pela direita, vira robô, bate na tela ("TOC TOC") e o vidro
// trinca, com som. Um balão mostra qual tarefa é; clicar nele abre a tarefa.
//
// A primeira aparição é 45 s depois que a urgente chega. Assim que alguém
// inicia o atendimento, o robô para de aparecer para ela. Nada bloqueia a tela:
// a animação some sozinha em poucos segundos e os cliques passam por ela.
// Com "reduzir movimento" ligado no Windows, aparece só o balão com o som.

import { requisitar } from '/js/api.js';
import { elemento, audioLiberado } from '/js/ui.js';

const INTERVALO_S = 45;
const CONSULTA_MS = 15_000;

let abrirTarefa = null;
let urgentes = [];        // [{ tarefa_id, titulo, chegouEm }] chegouEm em performance.now()
let ultimoRobo = -Infinity; // performance.now() da última aparição (nenhuma ainda)
let animando = false;

// ---------------------------------------------------------------------------
// Sons (sintetizados, sem arquivo de áudio)
// ---------------------------------------------------------------------------
function ruido(contexto, segundos) {
  const buffer = contexto.createBuffer(1, Math.ceil(contexto.sampleRate * segundos), contexto.sampleRate);
  const dados = buffer.getChannelData(0);
  for (let i = 0; i < dados.length; i++) dados[i] = Math.random() * 2 - 1;
  const fonte = contexto.createBufferSource();
  fonte.buffer = buffer;
  return fonte;
}

function envelope(contexto, inicio, pico, duracao, ataque = 0.004) {
  const ganho = contexto.createGain();
  ganho.gain.setValueAtTime(0.0001, inicio);
  ganho.gain.exponentialRampToValueAtTime(pico, inicio + ataque);
  ganho.gain.exponentialRampToValueAtTime(0.0001, inicio + duracao);
  return ganho;
}

// Motor do trator chegando.
function somMotor(contexto, t, duracao = 1.4) {
  const oscilador = contexto.createOscillator();
  oscilador.type = 'sawtooth';
  oscilador.frequency.setValueAtTime(48, t);
  oscilador.frequency.linearRampToValueAtTime(62, t + duracao * 0.7);
  oscilador.frequency.linearRampToValueAtTime(40, t + duracao);
  const filtro = contexto.createBiquadFilter();
  filtro.type = 'lowpass';
  filtro.frequency.value = 260;
  const ganho = envelope(contexto, t, 0.16, duracao, 0.15);
  oscilador.connect(filtro).connect(ganho).connect(contexto.destination);
  oscilador.start(t);
  oscilador.stop(t + duracao);
}

// Servos da transformação: "tchk-tchk-tchk".
function somTransformar(contexto, t) {
  [0, 0.22, 0.4, 0.62, 0.85].forEach((atraso, i) => {
    const oscilador = contexto.createOscillator();
    oscilador.type = 'square';
    oscilador.frequency.setValueAtTime(220 + i * 70, t + atraso);
    oscilador.frequency.exponentialRampToValueAtTime(900 + i * 120, t + atraso + 0.12);
    const ganho = envelope(contexto, t + atraso, 0.05, 0.14);
    oscilador.connect(ganho).connect(contexto.destination);
    oscilador.start(t + atraso);
    oscilador.stop(t + atraso + 0.15);

    const clique = ruido(contexto, 0.04);
    const filtro = contexto.createBiquadFilter();
    filtro.type = 'bandpass';
    filtro.frequency.value = 2500;
    clique.connect(filtro).connect(envelope(contexto, t + atraso + 0.12, 0.25, 0.04, 0.002)).connect(contexto.destination);
    clique.start(t + atraso + 0.12);
  });
}

// Batida no vidro: "TOC".
function somToc(contexto, t) {
  const grave = contexto.createOscillator();
  grave.type = 'sine';
  grave.frequency.setValueAtTime(210, t);
  grave.frequency.exponentialRampToValueAtTime(85, t + 0.09);
  grave.connect(envelope(contexto, t, 0.75, 0.16, 0.002)).connect(contexto.destination);
  grave.start(t);
  grave.stop(t + 0.17);

  const estalo = ruido(contexto, 0.06);
  const filtro = contexto.createBiquadFilter();
  filtro.type = 'bandpass';
  filtro.frequency.value = 1800;
  filtro.Q.value = 1.2;
  estalo.connect(filtro).connect(envelope(contexto, t, 0.5, 0.05, 0.001)).connect(contexto.destination);
  estalo.start(t);
}

// Vidro trincando e caindo em cacos.
function somVidro(contexto, t) {
  const quebra = ruido(contexto, 1.3);
  const passaAlta = contexto.createBiquadFilter();
  passaAlta.type = 'highpass';
  passaAlta.frequency.value = 2200;
  quebra.connect(passaAlta).connect(envelope(contexto, t, 0.55, 1.2, 0.003)).connect(contexto.destination);
  quebra.start(t);

  for (let i = 0; i < 22; i++) {
    const inicio = t + 0.05 + Math.random() * 0.9;
    const caco = contexto.createOscillator();
    caco.type = 'sine';
    caco.frequency.value = 2600 + Math.random() * 5200;
    caco.connect(envelope(contexto, inicio, 0.05 + Math.random() * 0.07, 0.08 + Math.random() * 0.18, 0.001))
      .connect(contexto.destination);
    caco.start(inicio);
    caco.stop(inicio + 0.3);
  }
}

function tocar(funcao, atrasoS = 0) {
  const contexto = audioLiberado();
  if (!contexto) return;
  funcao(contexto, contexto.currentTime + 0.02 + atrasoS);
}

// ---------------------------------------------------------------------------
// Desenho (vermelho da marca): um trator agrícola original que se monta em robô.
// Coordenadas do robô em pé (viewBox 300 x 340); o CSS (robo.css) leva cada
// peça para a posição de trator e a transição faz a transformação.
// ---------------------------------------------------------------------------
const SVG_ROBO = `
<svg class="robo-svg" viewBox="0 0 300 340" aria-hidden="true">
  <defs>
    <linearGradient id="robo-corpo" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ef3b3b"/><stop offset="1" stop-color="#b3121a"/>
    </linearGradient>
    <linearGradient id="robo-vidro" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#dbeafe"/><stop offset=".55" stop-color="#7cb4f0"/><stop offset="1" stop-color="#3b6fb0"/>
    </linearGradient>
  </defs>

  <g class="peca escape">
    <rect x="103" y="38" width="9" height="44" rx="2" fill="#4b5563"/>
    <rect x="100" y="34" width="15" height="8" rx="2" fill="#1f2937"/>
  </g>

  <g class="peca pernas">
    <rect x="118" y="158" width="64" height="20" rx="4" fill="#374151"/>
    <rect x="123" y="176" width="22" height="52" rx="3" fill="url(#robo-corpo)"/>
    <rect x="155" y="176" width="22" height="52" rx="3" fill="url(#robo-corpo)"/>
    <rect x="120" y="226" width="28" height="11" rx="3" fill="#f5c518"/>
    <rect x="152" y="226" width="28" height="11" rx="3" fill="#f5c518"/>
    <rect x="122" y="236" width="24" height="52" rx="3" fill="url(#robo-corpo)"/>
    <rect x="154" y="236" width="24" height="52" rx="3" fill="url(#robo-corpo)"/>
    <rect x="126" y="246" width="16" height="4" rx="1" fill="#7f1d1d"/>
    <rect x="158" y="246" width="16" height="4" rx="1" fill="#7f1d1d"/>
    <rect x="114" y="286" width="36" height="16" rx="4" fill="#1f2937"/>
    <rect x="150" y="286" width="36" height="16" rx="4" fill="#1f2937"/>
    <rect x="116" y="288" width="10" height="5" rx="1" fill="#f5c518"/>
    <rect x="174" y="288" width="10" height="5" rx="1" fill="#f5c518"/>
  </g>

  <!-- Capô: só existe no trator (desenhado já na posição de trator). -->
  <g class="peca capo">
    <rect x="48" y="226" width="146" height="66" rx="12" fill="url(#robo-corpo)"/>
    <rect x="48" y="226" width="146" height="9" rx="4" fill="#f5c518"/>
    <rect x="48" y="240" width="16" height="44" rx="4" fill="#7f1d1d"/>
    <path d="M52 248h8M52 256h8M52 264h8M52 272h8" stroke="#ef3b3b" stroke-width="3"/>
    <circle cx="56" cy="244" r="4" fill="#fde68a" class="farol"/>
    <rect x="84" y="246" width="70" height="5" rx="2" fill="#7f1d1d" opacity=".7"/>
  </g>

  <g class="peca roda roda-ombro-e"><g class="gira">
    <circle cx="100" cy="95" r="24" fill="#111827"/>
    <circle cx="100" cy="95" r="24" fill="none" stroke="#374151" stroke-width="5" stroke-dasharray="5 4"/>
    <circle cx="100" cy="95" r="12" fill="#f5c518"/>
    <path d="M100 85v20M90 95h20" stroke="#b45309" stroke-width="3"/>
    <circle cx="100" cy="95" r="3.5" fill="#1f2937"/>
  </g></g>
  <g class="peca roda roda-ombro-d"><g class="gira">
    <circle cx="200" cy="95" r="24" fill="#111827"/>
    <circle cx="200" cy="95" r="24" fill="none" stroke="#374151" stroke-width="5" stroke-dasharray="5 4"/>
    <circle cx="200" cy="95" r="12" fill="#f5c518"/>
    <path d="M200 85v20M190 95h20" stroke="#b45309" stroke-width="3"/>
    <circle cx="200" cy="95" r="3.5" fill="#1f2937"/>
  </g></g>
  <g class="peca roda roda-pe-e"><g class="gira">
    <circle cx="108" cy="294" r="10" fill="#111827"/>
    <circle cx="108" cy="294" r="5" fill="#f5c518"/>
    <path d="M108 289v10M103 294h10" stroke="#b45309" stroke-width="1.6"/>
  </g></g>
  <g class="peca roda roda-pe-d"><g class="gira">
    <circle cx="192" cy="294" r="10" fill="#111827"/>
    <circle cx="192" cy="294" r="5" fill="#f5c518"/>
    <path d="M192 289v10M187 294h10" stroke="#b45309" stroke-width="1.6"/>
  </g></g>

  <g class="peca tronco">
    <rect x="108" y="80" width="84" height="82" rx="9" fill="url(#robo-corpo)"/>
    <rect x="108" y="80" width="84" height="10" rx="5" fill="#f5c518"/>
    <rect x="116" y="94" width="30" height="28" rx="3" fill="url(#robo-vidro)"/>
    <rect x="154" y="94" width="30" height="28" rx="3" fill="url(#robo-vidro)"/>
    <path d="M120 98l8 0-10 18z M158 98l8 0-10 18z" fill="#fff" opacity=".55"/>
    <rect x="124" y="128" width="52" height="4" rx="2" fill="#7f1d1d"/>
    <rect x="124" y="135" width="52" height="4" rx="2" fill="#7f1d1d"/>
    <rect x="124" y="142" width="52" height="4" rx="2" fill="#7f1d1d"/>
    <circle class="farol" cx="117" cy="152" r="5" fill="#fde68a"/>
    <circle class="farol" cx="183" cy="152" r="5" fill="#fde68a"/>
  </g>

  <g class="peca braco braco-e">
    <rect x="86" y="100" width="20" height="54" rx="5" fill="url(#robo-corpo)"/>
    <circle cx="96" cy="156" r="8" fill="#374151"/>
    <rect x="84" y="158" width="24" height="44" rx="5" fill="#f5c518"/>
    <rect x="82" y="200" width="28" height="24" rx="6" fill="#374151"/>
    <path d="M88 208h16M88 214h16" stroke="#1f2937" stroke-width="2"/>
  </g>
  <g class="peca braco braco-d">
    <rect x="194" y="100" width="20" height="54" rx="5" fill="url(#robo-corpo)"/>
    <circle cx="204" cy="156" r="8" fill="#374151"/>
    <rect x="192" y="158" width="24" height="44" rx="5" fill="#f5c518"/>
    <g class="punho">
      <rect x="190" y="200" width="28" height="24" rx="6" fill="#374151"/>
      <path d="M196 208h16M196 214h16" stroke="#1f2937" stroke-width="2"/>
    </g>
  </g>

  <g class="peca cabeca">
    <rect x="142" y="70" width="16" height="12" rx="2" fill="#374151"/>
    <rect x="128" y="32" width="44" height="42" rx="9" fill="#b3121a"/>
    <rect x="128" y="32" width="44" height="9" rx="4" fill="#f5c518"/>
    <rect class="visor" x="133" y="47" width="34" height="11" rx="4" fill="#22d3ee"/>
    <rect x="140" y="62" width="20" height="7" rx="2" fill="#9ca3af"/>
    <path d="M136 32v-10M164 32v-10" stroke="#9ca3af" stroke-width="3" stroke-linecap="round"/>
    <circle cx="136" cy="21" r="3" fill="#ef4444"/><circle cx="164" cy="21" r="3" fill="#ef4444"/>
  </g>
</svg>`;

// Trincas do vidro a partir de (x, y): raios tortos e dois anéis ligando os raios.
function desenharTrincas(svg, x, y, forca) {
  const raios = forca > 1 ? 14 : 7;
  const alcance = forca > 1 ? [180, 520] : [50, 120];
  const pontasPorRaio = [];
  let caminho = '';

  for (let i = 0; i < raios; i++) {
    const angulo = (i / raios) * Math.PI * 2 + Math.random() * 0.35;
    const total = alcance[0] + Math.random() * (alcance[1] - alcance[0]);
    const pontos = [[x, y]];
    let distancia = 0;
    while (distancia < total) {
      distancia += 25 + Math.random() * 45;
      const desvio = angulo + (Math.random() - 0.5) * 0.35;
      pontos.push([x + Math.cos(desvio) * distancia, y + Math.sin(desvio) * distancia]);
    }
    pontasPorRaio.push(pontos);
    caminho += `M${pontos.map((p) => p.map((n) => n.toFixed(1)).join(' ')).join('L')}`;
  }

  // Anéis: ligam pontos vizinhos de raios adjacentes.
  for (const nivel of forca > 1 ? [1, 3] : [1]) {
    pontasPorRaio.forEach((pontos, i) => {
      const vizinho = pontasPorRaio[(i + 1) % pontasPorRaio.length];
      const a = pontos[Math.min(nivel, pontos.length - 1)];
      const b = vizinho[Math.min(nivel, vizinho.length - 1)];
      caminho += `M${a[0].toFixed(1)} ${a[1].toFixed(1)}L${b[0].toFixed(1)} ${b[1].toFixed(1)}`;
    });
  }

  const ns = 'http://www.w3.org/2000/svg';
  for (const classe of ['trinca-sombra', 'trinca']) {
    const linha = document.createElementNS(ns, 'path');
    linha.setAttribute('d', caminho);
    linha.setAttribute('class', classe);
    svg.append(linha);
  }
  const impacto = document.createElementNS(ns, 'circle');
  impacto.setAttribute('cx', x);
  impacto.setAttribute('cy', y);
  impacto.setAttribute('r', forca > 1 ? 26 : 12);
  impacto.setAttribute('class', 'trinca-impacto');
  svg.append(impacto);
}

function onomatopeia(palco, x, y, texto) {
  const balao = elemento('span', { classe: 'robo-toc', texto });
  balao.style.left = `${x}px`;
  balao.style.top = `${y}px`;
  palco.append(balao);
  setTimeout(() => balao.remove(), 900);
}

function minutosDesde(chegouEm) {
  const minutos = Math.floor((performance.now() - chegouEm) / 60000);
  return minutos < 1 ? 'menos de 1 minuto' : minutos === 1 ? '1 minuto' : `${minutos} minutos`;
}

function balaoTarefa(item, extras) {
  const abrir = elemento('button', { classe: 'robo-balao-abrir', texto: 'Abrir agora', attrs: { type: 'button' } });
  const fechar = elemento('button', { classe: 'robo-balao-fechar', texto: '×', attrs: { type: 'button', 'aria-label': 'Fechar' } });
  const balao = elemento('div', { classe: 'robo-balao', attrs: { role: 'alert' } },
    elemento('strong', { texto: 'TOC TOC! Urgente esperando atendimento!' }),
    elemento('span', { texto: `#${item.tarefa_id} — ${item.titulo}` }),
    elemento('small', {
      texto: `Ninguém iniciou o atendimento há ${minutosDesde(item.chegouEm)}${extras > 0 ? ` · e mais ${extras} urgente${extras > 1 ? 's' : ''}` : ''}`
    }),
    elemento('div', {}, abrir), fechar);
  abrir.addEventListener('click', () => abrirTarefa?.(item.tarefa_id));
  return { balao, fechar };
}

// ---------------------------------------------------------------------------
// A cena
// ---------------------------------------------------------------------------
const espera = (ms) => new Promise((resolver) => setTimeout(resolver, ms));

export async function mostrarRobo(item, extras = 0) {
  if (animando) return;
  animando = true;
  ultimoRobo = performance.now();

  const reduzir = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const palco = elemento('div', { classe: 'robo-palco', attrs: { 'aria-live': 'assertive' } });
  const vidro = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  vidro.setAttribute('class', 'robo-vidro');
  vidro.setAttribute('width', '100%');
  vidro.setAttribute('height', '100%');
  palco.append(vidro);
  document.body.append(palco);

  const { balao, fechar } = balaoTarefa(item, extras);
  let encerrar;
  const fim = new Promise((resolver) => { encerrar = resolver; });
  fechar.addEventListener('click', () => encerrar());
  balao.querySelector('.robo-balao-abrir').addEventListener('click', () => encerrar());

  try {
    if (reduzir) {
      tocar(somToc); tocar(somToc, 0.35); tocar(somVidro, 0.7);
      palco.append(balao);
      await Promise.race([espera(7000), fim]);
      return;
    }

    const ator = elemento('div', { classe: 'robo-ator trator' });
    ator.innerHTML = SVG_ROBO;
    palco.append(ator);

    // 1) O trator entra pela direita.
    tocar(somMotor);
    await espera(30);
    ator.classList.add('estacionado');
    await espera(1450);

    // 2) Vira robô.
    tocar(somTransformar);
    ator.classList.remove('trator');
    ator.classList.add('robo');
    await espera(1300);

    // 3) Chega perto do vidro e levanta o punho.
    ator.classList.add('perto');
    await espera(650);

    // 4) TOC... TOC... e o vidro trinca.
    for (const forca of [1, 2]) {
      ator.classList.add('batendo');
      await espera(140);
      const punho = ator.querySelector('.punho').getBoundingClientRect();
      const x = punho.left + punho.width / 2;
      const y = punho.top + punho.height / 2;
      tocar(somToc);
      if (forca > 1) tocar(somVidro, 0.03);
      desenharTrincas(vidro, x, y, forca);
      onomatopeia(palco, x, y, 'TOC!');
      document.body.classList.remove('robo-tremer');
      void document.body.offsetWidth;
      document.body.classList.add('robo-tremer');
      await espera(160);
      ator.classList.remove('batendo');
      await espera(forca > 1 ? 250 : 380);
    }

    // 5) Balão com a tarefa; o robô volta um passo e fica esperando.
    palco.append(balao);
    ator.classList.add('aguardando');
    await Promise.race([espera(5000), fim]);
  } finally {
    palco.classList.add('saindo');
    document.body.classList.remove('robo-tremer');
    await espera(600);
    palco.remove();
    animando = false;
  }
}

// ---------------------------------------------------------------------------
// Controle: quando aparecer
// ---------------------------------------------------------------------------
async function atualizarLista() {
  try {
    const dados = await requisitar('/api/tarefas/urgentes');
    const agora = performance.now();
    urgentes = dados.itens
      .filter((item) => item.minha && !item.atendimento_iniciado)
      .map((item) => ({
        tarefa_id: item.tarefa_id,
        titulo: item.titulo,
        chegouEm: agora - item.segundos_atribuidos * 1000
      }))
      .sort((a, b) => a.chegouEm - b.chegouEm);
  } catch (erro) {
    console.error('Robô: não foi possível ver as urgentes.', erro);
  }
}

let verificando = false;

function prontas() {
  const agora = performance.now();
  if (agora - ultimoRobo < INTERVALO_S * 1000) return [];
  return urgentes.filter((u) => agora - u.chegouEm >= INTERVALO_S * 1000);
}

async function verificar() {
  if (animando || verificando || !prontas().length) return;

  // Antes de aparecer, confere de novo: alguém pode ter iniciado o
  // atendimento há poucos segundos (a lista só se atualiza a cada 15 s).
  verificando = true;
  try {
    await atualizarLista();
  } finally {
    verificando = false;
  }
  const vencidas = prontas();
  if (animando || !vencidas.length) return;

  // Aba escondida: não adianta animar; toca só o TOC TOC e o vidro.
  if (document.visibilityState !== 'visible') {
    ultimoRobo = performance.now();
    tocar(somToc); tocar(somToc, 0.35); tocar(somVidro, 0.45);
    return;
  }
  mostrarRobo(vencidas[0], vencidas.length - 1);
}

export function iniciarRoboUrgente(opcoes = {}) {
  abrirTarefa = opcoes.abrirTarefa ?? null;
  atualizarLista();
  setInterval(atualizarLista, CONSULTA_MS);
  setInterval(verificar, 1000);
}

// Chamado quando chega ou muda uma tarefa: a lista se atualiza na hora,
// e uma urgente finalizada para de chamar o robô imediatamente.
export function atualizarUrgentesDoRobo() {
  return atualizarLista();
}
