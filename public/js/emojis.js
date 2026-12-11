// Emojis do Helpdesk ANR: 30 emojis padrão (Unicode). No Windows aparecem
// coloridos, no visual do próprio Windows (fonte Segoe UI Emoji); em outros
// aparelhos, no visual do sistema. O emoji vai direto no texto.
//
// Textos antigos usavam códigos (":ok:", ":urgente:"...): comEmojis troca
// esses códigos pelo emoji equivalente, então nada antigo fica quebrado.
import { elemento } from '/js/ui.js';

export const EMOJIS = [
  { emoji: '😀', nome: 'Feliz' },
  { emoji: '😂', nome: 'Risada' },
  { emoji: '😉', nome: 'Piscadinha' },
  { emoji: '😍', nome: 'Apaixonado' },
  { emoji: '😮', nome: 'Surpreso' },
  { emoji: '🤔', nome: 'Pensativo' },
  { emoji: '😢', nome: 'Triste' },
  { emoji: '😡', nome: 'Bravo' },
  { emoji: '👍', nome: 'Joinha' },
  { emoji: '👎', nome: 'Não curti' },
  { emoji: '👏', nome: 'Palmas' },
  { emoji: '🙏', nome: 'Obrigado / por favor' },
  { emoji: '✅', nome: 'Feito' },
  { emoji: '❌', nome: 'Não' },
  { emoji: '⚠️', nome: 'Atenção' },
  { emoji: '🔥', nome: 'Urgente' },
  { emoji: '❓', nome: 'Dúvida' },
  { emoji: '💡', nome: 'Ideia' },
  { emoji: '❤️', nome: 'Coração' },
  { emoji: '🎉', nome: 'Comemorar' },
  { emoji: '❗', nome: 'Exclamação / importante' },
  { emoji: '🙂', nome: 'Sorriso' },
  { emoji: '😅', nome: 'Ufa' },
  { emoji: '😎', nome: 'Tranquilo' },
  { emoji: '👀', nome: 'Olhando / acompanhando' },
  { emoji: '💪', nome: 'Força' },
  { emoji: '🙌', nome: 'Oba' },
  { emoji: '📌', nome: 'Fixado / lembrar' },
  { emoji: '⏰', nome: 'Prazo / horário' },
  { emoji: '🚀', nome: 'Pra já' }
];

// Códigos do pacote antigo → emoji equivalente.
const ANTIGOS = {
  feliz: '😀', risada: '😂', piscadinha: '😉', apaixonado: '😍', surpreso: '😮',
  pensativo: '🤔', triste: '😢', bravo: '😡', joinha: '👍', ok: '✅', nao: '❌',
  atencao: '⚠️', urgente: '🚨', duvida: '❓', ideia: '💡', coracao: '❤️',
  estrela: '⭐', trofeu: '🏆', relogio: '⏰', calendario: '📅', documento: '📄',
  anexo: '📎', telefone: '📞', email: '📧', dinheiro: '💰', computador: '💻',
  ferramenta: '🔧', trator: '🚜', caminhao: '🚚', broto: '🌱', milho: '🌽',
  soja: '🫘', trigo: '🌾', saco: '📦', silo: '🏭', celeiro: '🏡', cerca: '🚧',
  vaca: '🐄', porco: '🐖', galinha: '🐔', sol: '☀️', chuva: '🌧️', gota: '💧'
};
const PADRAO = /:([a-z]{2,20}):/g;

// Recebe uma lista de pedaços (texto e elementos) e troca, nos textos, os
// códigos antigos conhecidos pelo emoji. Códigos desconhecidos ficam como texto.
export function comEmojis(partes) {
  const saida = [];
  for (const parte of [].concat(partes)) {
    if (typeof parte !== 'string') { saida.push(parte); continue; }
    saida.push(parte.replace(PADRAO, (codigo, nome) => ANTIGOS[nome] ?? codigo));
  }
  return saida;
}

// Botão que abre a grade de emojis e insere o emoji no campo, na posição do
// cursor. Devolve o botão (o painel fica dentro dele).
export function botaoEmojis(campo) {
  const caixa = elemento('div', { classe: 'emoji-seletor' });
  const botao = elemento('button', {
    classe: 'emoji-botao',
    attrs: { type: 'button', title: 'Inserir emoji', 'aria-label': 'Inserir emoji', 'aria-expanded': 'false' }
  }, elemento('span', { classe: 'emoji-char', texto: '😀', attrs: { 'aria-hidden': 'true' } }));

  const opcoes = EMOJIS.map((item) => {
    const opcao = elemento('button', {
      classe: 'emoji-opcao',
      attrs: { type: 'button', title: item.nome, 'aria-label': item.nome }
    }, elemento('span', { classe: 'emoji-char', texto: item.emoji }));
    opcao.addEventListener('click', () => {
      inserir(campo, item.emoji);
      fechar();
    });
    return opcao;
  });
  const painel = elemento('div', { classe: 'emoji-painel', attrs: { role: 'dialog', 'aria-label': 'Emojis', hidden: true } },
    elemento('div', { classe: 'emoji-grade' }, ...opcoes));

  function abrir() {
    painel.hidden = false;
    botao.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', foraDoPainel, true);
  }
  function fechar() {
    painel.hidden = true;
    botao.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', foraDoPainel, true);
  }
  function foraDoPainel(evento) {
    if (!caixa.contains(evento.target)) fechar();
  }

  botao.addEventListener('click', () => (painel.hidden ? abrir() : fechar()));
  painel.addEventListener('keydown', (evento) => {
    if (evento.key === 'Escape') { evento.preventDefault(); evento.stopPropagation(); fechar(); botao.focus(); }
  });

  caixa.append(botao, painel);
  return caixa;
}

function inserir(campo, texto) {
  const inicio = campo.selectionStart ?? campo.value.length;
  const fim = campo.selectionEnd ?? campo.value.length;
  const antes = campo.value.slice(0, inicio);
  const espaco = antes && !/\s$/.test(antes) ? ' ' : '';
  campo.setRangeText(`${espaco}${texto} `, inicio, fim, 'end');
  campo.dispatchEvent(new Event('input', { bubbles: true }));
  campo.focus();
}
