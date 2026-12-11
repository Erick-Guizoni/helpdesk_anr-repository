// Seletor de colaboradores (o mesmo visual do Agendar reunião): chips com os
// escolhidos, busca por nome ou setor e lista com caixas de seleção.
//
// pessoas: [{ id, nome, setor }]. Devolve o elemento e funções para ler e
// definir os escolhidos.
import { elemento } from '/js/ui.js';

function semAcento(texto) {
  return String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

export function criarSeletorPessoas(pessoas, { rotulo = 'Colaboradores', vazio = 'Ninguém escolhido ainda', aoMudar = null } = {}) {
  const porId = new Map(pessoas.map((p) => [Number(p.id), p]));
  const escolhidos = new Set();
  const chips = elemento('div', { classe: 'chips', attrs: { 'aria-live': 'polite' } });
  const busca = elemento('input', {
    attrs: { type: 'search', autocomplete: 'off', placeholder: 'Buscar por nome ou setor', 'aria-label': `Buscar ${rotulo.toLowerCase()}` }
  });
  const opcoes = elemento('div', { classe: 'opcoes-pessoas', attrs: { role: 'group', 'aria-label': rotulo } });

  function mudou() {
    desenharChips();
    aoMudar?.([...escolhidos]);
  }

  function desenharChips() {
    chips.replaceChildren(...[...escolhidos].map((id) => {
      const pessoa = porId.get(id);
      const remover = elemento('button', { texto: '×', attrs: { type: 'button', 'aria-label': `Remover ${pessoa.nome}` } });
      remover.addEventListener('click', () => {
        escolhidos.delete(id);
        mudou();
        desenharOpcoes();
      });
      return elemento('span', { classe: 'chip' }, pessoa.nome, remover);
    }));
    if (!escolhidos.size) chips.append(elemento('span', { classe: 'chips-vazio', texto: vazio }));
  }

  function desenharOpcoes() {
    const termo = semAcento(busca.value.trim());
    const filtradas = pessoas.filter((p) => !termo || semAcento(`${p.nome} ${p.setor}`).includes(termo));
    opcoes.replaceChildren(...filtradas.map((p) => {
      const caixa = elemento('input', { attrs: { type: 'checkbox' } });
      caixa.checked = escolhidos.has(Number(p.id));
      caixa.addEventListener('change', () => {
        if (caixa.checked) escolhidos.add(Number(p.id)); else escolhidos.delete(Number(p.id));
        mudou();
      });
      return elemento('label', { classe: 'opcao-pessoa' }, caixa,
        elemento('span', { texto: p.nome }), elemento('small', { texto: p.setor }));
    }));
    if (!filtradas.length) opcoes.append(elemento('p', { classe: 'vazio-inline', texto: 'Ninguém encontrado.' }));
  }

  busca.addEventListener('input', desenharOpcoes);
  // Enter na busca marca o primeiro da lista (e não envia o formulário).
  busca.addEventListener('keydown', (evento) => {
    if (evento.key !== 'Enter') return;
    evento.preventDefault();
    const primeira = opcoes.querySelector('input[type=checkbox]:not(:checked)');
    if (primeira) { primeira.checked = true; primeira.dispatchEvent(new Event('change')); }
  });

  desenharChips();
  desenharOpcoes();

  return {
    elemento: elemento('div', { classe: 'campo seletor-pessoas' },
      elemento('span', { texto: rotulo }), chips, busca, opcoes),
    escolhidos: () => [...escolhidos],
    // Define os escolhidos; devolve quantos ids não existem mais (inativos).
    definir(ids) {
      escolhidos.clear();
      let fora = 0;
      for (const id of ids) {
        if (porId.has(Number(id))) escolhidos.add(Number(id)); else fora++;
      }
      mudou();
      desenharOpcoes();
      return fora;
    },
    focar: () => busca.focus()
  };
}
