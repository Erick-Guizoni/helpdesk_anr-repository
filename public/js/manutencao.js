// Manutenção programada, do lado da tela.
//
// - Aviso no topo quando há manutenção marcada para os próximos 3 dias.
// - Durante a manutenção, quem não é administrador vê a tela cheia com o
//   robô ferreiro martelando um PC antigo e não consegue usar o sistema
//   (a API também recusa: 503). Quando termina, a tela recarrega sozinha.
// - O administrador vê a mesma tela, com o botão "Entrar mesmo assim", e
//   depois uma faixa lembrando que a manutenção está em andamento.
// - Novidades: depois de uma manutenção concluída com descrição, cada usuário
//   vê uma vez uma janela com o que mudou (fica marcado no servidor).

import { requisitar } from '/js/api.js';
import { elemento } from '/js/ui.js';

const CONSULTA_MS = 60_000;
const AVISO_ANTES_H = 72;

let souAdmin = false;
let bloqueado = false;       // a tela do robô está aberta
let adminLiberado = false;   // admin clicou em "Entrar mesmo assim"
let temporizador = null;
let novidadeAberta = null;   // id da novidade na tela (não abre duas vezes)
// O admin que clicou em "Entrar mesmo assim" continua liberado ao recarregar
// a página (vale só para esta manutenção e esta aba).
const CHAVE_LIBERADA = 'helpdesk-manutencao-liberada';

function periodo(m) {
  return m.data_inicio === m.data_fim
    ? `${m.data_inicio.slice(0, 5)} das ${m.hora_inicio} às ${m.hora_fim}`
    : `de ${m.data_inicio.slice(0, 5)} ${m.hora_inicio} até ${m.data_fim.slice(0, 5)} ${m.hora_fim}`;
}

// ---------------------------------------------------------------------------
// Robô ferreiro martelando um PC branco estilo anos 90 (desenho próprio)
// ---------------------------------------------------------------------------
const ROBO_FERREIRO = `
<svg class="ferreiro-svg" viewBox="0 0 540 340" role="img" aria-label="Robô ferreiro martelando um computador antigo">
  <defs>
    <linearGradient id="fer-metal" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#d1d5db"/><stop offset="1" stop-color="#6b7280"/>
    </linearGradient>
    <linearGradient id="fer-bege" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#f4f1e6"/><stop offset="1" stop-color="#d9d3bf"/>
    </linearGradient>
    <radialGradient id="fer-brilho" cx=".5" cy=".5" r=".5">
      <stop offset="0" stop-color="#fde68a"/><stop offset="1" stop-color="#f59e0b" stop-opacity="0"/>
    </radialGradient>
  </defs>

  <ellipse cx="270" cy="318" rx="235" ry="12" fill="#000" opacity=".25"/>

  <!-- PC: monitor de tubo e gabinete deitado, bege -->
  <g class="fer-pc">
    <rect x="300" y="236" width="196" height="56" rx="6" fill="url(#fer-bege)" stroke="#bfb8a0" stroke-width="2"/>
    <rect x="316" y="252" width="62" height="7" rx="2" fill="#8d8670"/>
    <rect x="316" y="266" width="62" height="7" rx="2" fill="#8d8670"/>
    <rect x="440" y="254" width="18" height="12" rx="2" fill="#cfc8b2" stroke="#a59e86"/>
    <circle cx="474" cy="276" r="3.5" fill="#22c55e"/>
    <rect x="318" y="72" width="166" height="160" rx="10" fill="url(#fer-bege)" stroke="#bfb8a0" stroke-width="2"/>
    <rect x="332" y="86" width="138" height="112" rx="8" fill="#b9b29c"/>
    <rect x="340" y="94" width="122" height="96" rx="4" fill="#0f7c7c"/>
    <!-- janelinha na tela -->
    <rect x="356" y="110" width="88" height="56" fill="#c0c0c0" stroke="#fff" stroke-width="1"/>
    <rect x="358" y="112" width="84" height="10" fill="#0b2a8a"/>
    <rect x="432" y="114" width="7" height="6" fill="#c0c0c0"/>
    <rect x="364" y="130" width="56" height="4" fill="#6b7280"/>
    <rect x="364" y="139" width="44" height="4" fill="#6b7280"/>
    <rect x="364" y="150" width="68" height="9" fill="#9ca3af" class="fer-barra"/>
    <rect x="364" y="150" width="30" height="9" fill="#0b2a8a" class="fer-progresso"/>
    <rect x="340" y="178" width="122" height="12" fill="#c0c0c0"/>
    <rect x="342" y="180" width="26" height="8" fill="#d1d5db" stroke="#6b7280" stroke-width=".8"/>
    <rect x="376" y="206" width="50" height="5" rx="2" fill="#a59e86"/>
    <circle cx="456" cy="214" r="4" fill="#cfc8b2" stroke="#a59e86"/>
    <rect x="378" y="232" width="46" height="6" fill="#cfc8b2"/>
  </g>

  <!-- faíscas no ponto da martelada -->
  <g class="fer-faiscas">
    <circle cx="322" cy="84" r="26" fill="url(#fer-brilho)"/>
    <path d="M322 84 l-22 -18 M322 84 l-6 -28 M322 84 l16 -24 M322 84 l-28 4 M322 84 l-18 20" stroke="#fbbf24" stroke-width="3" stroke-linecap="round"/>
    <path d="M300 60 l-4 -4 M338 58 l4 -5 M292 92 l-6 2" stroke="#fde68a" stroke-width="2" stroke-linecap="round"/>
  </g>

  <!-- Robô -->
  <g class="fer-robo">
    <!-- pernas -->
    <rect x="128" y="236" width="26" height="62" rx="5" fill="url(#fer-metal)"/>
    <rect x="170" y="236" width="26" height="62" rx="5" fill="url(#fer-metal)"/>
    <rect x="120" y="292" width="40" height="16" rx="5" fill="#1f2937"/>
    <rect x="164" y="292" width="40" height="16" rx="5" fill="#1f2937"/>
    <!-- corpo -->
    <rect x="104" y="128" width="116" height="116" rx="16" fill="url(#fer-metal)" stroke="#4b5563" stroke-width="2"/>
    <!-- avental de couro -->
    <path d="M118 150 h88 v92 q-44 14 -88 0 z" fill="#8b5a2b"/>
    <path d="M118 150 h88" stroke="#5b3714" stroke-width="4"/>
    <rect x="146" y="196" width="32" height="22" rx="3" fill="#6f441d"/>
    <path d="M118 150 l-10 -18 M206 150 l10 -18" stroke="#5b3714" stroke-width="4" stroke-linecap="round"/>
    <!-- braço de trás (segura o PC) -->
    <rect x="212" y="150" width="70" height="18" rx="9" fill="url(#fer-metal)" stroke="#4b5563"/>
    <circle cx="290" cy="160" r="12" fill="#4b5563"/>
    <!-- cabeça -->
    <rect x="160" y="112" width="8" height="18" fill="#4b5563"/>
    <rect x="114" y="54" width="100" height="70" rx="14" fill="url(#fer-metal)" stroke="#4b5563" stroke-width="2"/>
    <rect x="126" y="72" width="76" height="26" rx="10" fill="#111827"/>
    <circle cx="146" cy="85" r="7" fill="#f5c518" class="fer-olho"/>
    <circle cx="182" cy="85" r="7" fill="#f5c518" class="fer-olho"/>
    <rect x="142" y="106" width="44" height="5" rx="2" fill="#4b5563"/>
    <line x1="164" y1="54" x2="164" y2="36" stroke="#4b5563" stroke-width="4"/>
    <circle cx="164" cy="32" r="6" fill="#e3101a" class="fer-antena"/>
    <!-- braço do martelo (gira no ombro) -->
    <g class="fer-braco">
      <circle cx="214" cy="146" r="13" fill="#4b5563"/>
      <rect x="212" y="137" width="78" height="18" rx="9" fill="url(#fer-metal)" stroke="#4b5563"/>
      <circle cx="292" cy="146" r="11" fill="#4b5563"/>
      <rect x="288" y="86" width="9" height="74" rx="3" fill="#92400e"/>
      <rect x="270" y="70" width="46" height="26" rx="4" fill="#374151" stroke="#1f2937" stroke-width="2"/>
      <rect x="273" y="73" width="40" height="6" rx="2" fill="#6b7280"/>
    </g>
  </g>
</svg>`;

function telaManutencao(m) {
  const entrar = souAdmin ? elemento('button', {
    classe: 'manutencao-entrar', texto: 'Entrar mesmo assim (administrador)', attrs: { type: 'button' }
  }) : null;
  const concluir = souAdmin ? elemento('button', {
    classe: 'manutencao-concluir', texto: 'Concluir manutenção e liberar o sistema', attrs: { type: 'button' }
  }) : null;
  concluir?.addEventListener('click', () => concluirManutencao(m, concluir));
  const tela = elemento('div', {
    classe: 'manutencao-tela',
    attrs: { role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'manutencao-titulo' }
  },
  elemento('div', { classe: 'manutencao-faixa', attrs: { 'aria-hidden': 'true' } }),
  elemento('div', { classe: 'manutencao-cartao' },
    elemento('div', { classe: 'manutencao-desenho' }),
    elemento('h1', { texto: 'Sistema em manutenção', attrs: { id: 'manutencao-titulo' } }),
    elemento('p', { classe: 'manutencao-frase', texto: 'Lembre-se: manutenções são necessárias.' }),
    elemento('p', { classe: 'manutencao-motivo', texto: m.titulo }),
    elemento('p', { classe: 'manutencao-volta' },
      'Voltamos às ', elemento('strong', { texto: m.hora_fim }),
      m.data_fim !== m.data_inicio ? ` de ${m.data_fim.slice(0, 5)}` : '',
      '. Esta tela libera sozinha quando a manutenção terminar.'),
    souAdmin ? elemento('div', { classe: 'manutencao-botoes' }, concluir, entrar) : ''),
  elemento('div', { classe: 'manutencao-faixa embaixo', attrs: { 'aria-hidden': 'true' } }));
  tela.querySelector('.manutencao-desenho').innerHTML = ROBO_FERREIRO;
  entrar?.addEventListener('click', () => {
    adminLiberado = true;
    try { sessionStorage.setItem(CHAVE_LIBERADA, String(m.id)); } catch { /* sem storage */ }
    tirarTela();
    if (!document.querySelector('#conteudo')?.children.length) window.location.reload();
    desenharFaixa({ ativa: m });
  });
  return tela;
}

// "Concluir manutenção" (administrador): libera o sistema para todos.
async function concluirManutencao(m, botao) {
  if (!window.confirm('Concluir a manutenção agora? O sistema é liberado para todos na hora.')) return;
  botao.disabled = true;
  try {
    await requisitar(`/api/manutencoes/${m.id}/encerrar`, { method: 'POST' });
    try { sessionStorage.removeItem(CHAVE_LIBERADA); } catch { /* sem storage */ }
    window.location.reload();
  } catch (erro) {
    window.alert(`Não foi possível concluir: ${erro.message}`);
    botao.disabled = false;
  }
}

function tirarTela() {
  document.querySelector('.manutencao-tela')?.remove();
  document.documentElement.classList.remove('em-manutencao');
  bloqueado = false;
}

// Mostra a tela do robô (também chamado pela api.js quando chega um 503).
export function mostrarManutencao(m) {
  if (!m || (souAdmin && adminLiberado)) return;
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  document.querySelector('.manutencao-tela')?.remove();
  document.body.append(telaManutencao(m));
  document.documentElement.classList.add('em-manutencao');
  bloqueado = true;
  agendarConsulta();
}

// Faixa no topo: manutenção marcada (todos) ou em andamento (admin liberado).
function desenharFaixa({ ativa, proxima }) {
  document.querySelector('.aviso-manutencao')?.remove();
  let texto = null;
  let classe = 'aviso-manutencao';
  if (ativa && souAdmin && adminLiberado) {
    texto = `Manutenção em andamento até ${ativa.hora_fim}: só administradores estão usando o sistema.`;
    classe += ' em-andamento';
  } else if (proxima && new Date(proxima.inicio_em) - Date.now() < AVISO_ANTES_H * 3600e3) {
    texto = `Manutenção programada ${periodo(proxima)}: o sistema ficará indisponível nesse período. ${proxima.titulo}`;
  }
  if (!texto) return;
  const icone = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icone.setAttribute('class', 'icone');
  icone.setAttribute('aria-hidden', 'true');
  icone.innerHTML = '<use href="#i-cone"/>';
  const faixa = elemento('div', { classe, attrs: { role: 'status' } }, icone, elemento('span', { texto }));
  if (ativa && souAdmin && adminLiberado) {
    const concluir = elemento('button', { classe: 'faixa-concluir', texto: 'Concluir manutenção', attrs: { type: 'button' } });
    concluir.addEventListener('click', () => concluirManutencao(ativa, concluir));
    faixa.append(concluir);
  }
  document.querySelector('.navegacao')?.after(faixa);
}

// Texto da descrição: linhas com "-", "*" ou "•" viram lista; o resto, parágrafo.
function corpoNovidade(texto) {
  const blocos = [];
  let lista = null;
  for (const linha of String(texto).split(/\r?\n/)) {
    const item = linha.match(/^\s*[-*•]\s+(.*)$/);
    if (item) {
      if (!lista) { lista = elemento('ul'); blocos.push(lista); }
      lista.append(elemento('li', { texto: item[1] }));
    } else if (linha.trim()) {
      lista = null;
      blocos.push(elemento('p', { texto: linha.trim() }));
    } else {
      lista = null;
    }
  }
  return blocos;
}

function mostrarNovidade(m) {
  if (novidadeAberta === m.id) return;
  novidadeAberta = m.id;
  const entendi = elemento('button', { classe: 'botao botao-principal', texto: 'Entendi', attrs: { type: 'submit' } });
  const dialog = elemento('dialog', { classe: 'novidades-dialog', attrs: { 'aria-labelledby': 'novidades-titulo' } },
    elemento('form', { attrs: { method: 'dialog' } },
      elemento('p', { classe: 'novidades-selo', texto: '✨ Novidades' }),
      elemento('h2', { texto: m.titulo, attrs: { id: 'novidades-titulo' } }),
      elemento('p', { classe: 'novidades-data', texto: `Manutenção de ${m.data_inicio}` }),
      elemento('div', { classe: 'novidades-corpo' }, ...corpoNovidade(m.descricao)),
      elemento('div', { classe: 'novidades-acoes' }, entendi)));
  dialog.addEventListener('close', () => {
    dialog.remove();
    requisitar(`/api/manutencoes/${m.id}/novidade-vista`, { method: 'POST' }).catch(() => {});
  });
  document.body.append(dialog);
  dialog.showModal();
  entendi.focus();
}

async function consultar() {
  const dados = await requisitar('/api/manutencoes/ativa');
  souAdmin = Boolean(dados.sou_admin);
  if (dados.ativa && souAdmin) {
    try { adminLiberado = adminLiberado || sessionStorage.getItem(CHAVE_LIBERADA) === String(dados.ativa.id); } catch { /* sem storage */ }
  }
  if (dados.ativa) {
    if (!(souAdmin && adminLiberado)) mostrarManutencao(dados.ativa);
  } else if (bloqueado) {
    // Terminou: libera e recarrega a tela normal.
    window.location.reload();
    return dados;
  } else {
    adminLiberado = false;
  }
  desenharFaixa(dados);
  if (dados.novidade && !bloqueado) mostrarNovidade(dados.novidade);
  return dados;
}

function agendarConsulta() {
  if (temporizador) return;
  temporizador = setInterval(() => { consultar().catch(() => {}); }, CONSULTA_MS);
}

// No início do app. Devolve true quando a tela ficou bloqueada (o app não
// carrega o resto até a manutenção acabar).
export async function iniciarManutencao(usuario) {
  souAdmin = usuario?.perfil_id === 1;
  agendarConsulta();
  try {
    await consultar();
  } catch {
    return false;
  }
  return bloqueado;
}

// Chamado pelo evento "manutencao-atualizada" (agendou, começou, terminou...).
export function atualizarManutencao() {
  return consultar().catch(() => {});
}
