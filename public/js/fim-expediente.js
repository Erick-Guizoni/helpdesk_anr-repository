// Aviso de fim de expediente: às 17:00 (de segunda a sexta) aparece uma
// mensagem para todos que estão com o helpdesk aberto. Quem abrir o sistema
// entre 17:00 e 17:59 também vê. Aparece uma vez por dia em cada navegador.

import { requisitar } from '/js/api.js';
import { elemento } from '/js/ui.js';

const HORA = 17;          // horário do aviso
const ATE_HORA = 18;      // depois disso não mostra mais no dia
const DIAS = [1, 2, 3, 4, 5]; // 0 = domingo ... 6 = sábado
const MENSAGEM = 'Seu expediente está chegando ao fim, lembre de conferir suas tarefas pendentes.';

function chaveDoDia(agora) {
  const d = `${agora.getFullYear()}-${agora.getMonth() + 1}-${agora.getDate()}`;
  return `helpdesk-fim-expediente-${d}`;
}

function jaMostrou(agora) {
  try { return localStorage.getItem(chaveDoDia(agora)) === '1'; } catch { return false; }
}

function marcarMostrado(agora) {
  try { localStorage.setItem(chaveDoDia(agora), '1'); } catch { /* sem storage */ }
}

async function contarPendentes() {
  try {
    const { tarefas } = await requisitar('/api/tarefas/minhas');
    return tarefas.filter((t) => ['PENDENTE', 'EM_ANDAMENTO'].includes(t.status_atribuicao)).length;
  } catch {
    return null;
  }
}

async function mostrar(abrirAtribuidas) {
  const agora = new Date();
  if (jaMostrou(agora) || document.querySelector('.modal-fim-expediente')) return;
  marcarMostrado(agora);

  const pendentes = await contarPendentes();
  const aviso = elemento('dialog', {
    classe: 'modal-pequeno modal-atencao modal-fim-expediente', attrs: { role: 'alertdialog' }
  });

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'atencao-icone');
  svg.setAttribute('aria-hidden', 'true');
  const uso = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  uso.setAttribute('href', '#i-sino');
  svg.append(uso);

  const ver = elemento('button', { classe: 'botao-acao', texto: 'Ver minhas tarefas', attrs: { type: 'button' } });
  const fechar = elemento('button', { classe: 'botao-secundario', texto: 'Fechar', attrs: { type: 'submit' } });
  ver.addEventListener('click', () => { aviso.close(); abrirAtribuidas?.(); });

  const resumo = pendentes === null ? null
    : pendentes === 0 ? 'Você não tem tarefas em aberto. Bom descanso!'
    : `Você tem ${pendentes} tarefa${pendentes > 1 ? 's' : ''} em aberto.`;

  aviso.append(elemento('form', { attrs: { method: 'dialog' } },
    svg,
    elemento('h2', { texto: 'Fim do expediente' }),
    elemento('p', { texto: MENSAGEM }),
    resumo ? elemento('p', { classe: 'fim-expediente-resumo', texto: resumo }) : null,
    elemento('div', { classe: 'modal-acoes' }, fechar, ver)));

  document.body.append(aviso);
  aviso.addEventListener('close', () => aviso.remove());
  aviso.showModal();
  ver.focus();
}

export function iniciarFimExpediente({ abrirAtribuidas } = {}) {
  // Confere a cada 30 s: funciona mesmo se o computador dormir ou o relógio mudar.
  const conferir = () => {
    const agora = new Date();
    if (!DIAS.includes(agora.getDay())) return;
    const hora = agora.getHours();
    if (hora >= HORA && hora < ATE_HORA) mostrar(abrirAtribuidas);
  };
  conferir();
  setInterval(conferir, 30 * 1000);
}
