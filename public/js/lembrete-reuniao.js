// Aviso na tela 5 minutos antes da reunião, com 3 bipes.
// O servidor (services/lembrete-reuniao.js) só manda para o responsável e os
// participantes. Com várias abas abertas, o aviso aparece em todas, mas os
// bipes tocam uma vez só.
import { elemento, tocarAlerta } from '/js/ui.js';

const abertos = new Set();

function bipUmaVez(chave) {
  try {
    const agora = Date.now();
    const anterior = Number(localStorage.getItem(chave) || 0);
    if (agora - anterior < 10 * 60 * 1000) return;
    localStorage.setItem(chave, String(agora));
  } catch { /* sem storage: toca mesmo assim */ }
  tocarAlerta('reuniao');
}

function iconeRelogio() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'lembrete-icone');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/><circle cx="12" cy="15.3" r="0.9"/>';
  return svg;
}

export function mostrarLembreteReuniao(dados) {
  const chave = `helpdesk-bip-reuniao-${dados.reuniao_id}-${dados.hora_inicio}`;
  // Pequena espera aleatória: duas abas recebendo juntas não bipam as duas.
  setTimeout(() => bipUmaVez(chave), Math.random() * 300);

  if (abertos.has(chave)) return;
  abertos.add(chave);

  const quando = dados.minutos <= 1 ? 'em 1 minuto' : `em ${dados.minutos} minutos`;
  const horario = dados.hora_fim ? `${dados.hora_inicio} às ${dados.hora_fim}` : dados.hora_inicio;

  const ok = elemento('button', { classe: 'botao-acao', texto: 'Ok, entendi', attrs: { type: 'submit' } });
  const ver = elemento('button', { classe: 'botao-secundario', texto: 'Ver reuniões', attrs: { type: 'button' } });
  const acoes = [ver, ok];
  if (dados.link) {
    const entrar = elemento('a', {
      classe: 'botao-acao botao-entrar-reuniao', texto: 'Entrar na reunião',
      attrs: { href: dados.link, target: '_blank', rel: 'noopener noreferrer' }
    });
    entrar.addEventListener('click', () => janela.close());
    acoes.splice(1, 0, entrar);
  }

  const janela = elemento('dialog', { classe: 'modal-pequeno modal-lembrete-reuniao', attrs: { role: 'alertdialog', 'aria-label': 'Reunião em breve' } },
    elemento('form', { attrs: { method: 'dialog' } },
      iconeRelogio(),
      elemento('h2', { texto: `Reunião ${quando}` }),
      elemento('p', { classe: 'lembrete-titulo', texto: dados.titulo }),
      elemento('p', { classe: 'lembrete-horario', texto: `Hoje, ${horario}` }),
      elemento('div', { classe: 'modal-acoes' }, ...acoes)));

  ver.addEventListener('click', () => {
    janela.close();
    document.querySelector('[data-modulo="reunioes"]')?.click();
  });
  janela.addEventListener('close', () => {
    abertos.delete(chave);
    janela.remove();
  });

  document.body.append(janela);
  janela.showModal();
  ok.focus();
}
