// Pergunta como finalizar quando a tarefa tem outros responsáveis em aberto:
//   - só a minha parte (os outros continuam com a deles);
//   - para todos (encerra a tarefa para todos os responsáveis).
// Devolve 'MINHA', 'TODOS' ou null (cancelou).

import { elemento } from '/js/ui.js';

export function perguntarFinalizacao({ tarefa, outros, nomes = [] }) {
  // Ninguém mais em aberto: só confirma.
  if (!outros) {
    return Promise.resolve(confirm('Finalizar sua atribuição? Ela não poderá ser reaberta.') ? 'MINHA' : null);
  }

  return new Promise((resolver) => {
    const dialog = elemento('dialog', { classe: 'modal-pequeno modal-finalizar' });
    let escolha = null;

    const opcao = (valor, titulo, texto, classe) => {
      const botao = elemento('button', { classe: `opcao-finalizar ${classe}`, attrs: { type: 'button', value: valor } },
        elemento('strong', { texto: titulo }),
        elemento('span', { texto }));
      botao.addEventListener('click', () => { escolha = valor; dialog.close(); });
      return botao;
    };

    const quem = nomes.length
      ? `Ainda em aberto com: ${nomes.join(', ')}.`
      : `Mais ${outros} ${outros === 1 ? 'pessoa está' : 'pessoas estão'} com a parte em aberto.`;

    const cancelar = elemento('button', { classe: 'botao-secundario', texto: 'Cancelar', attrs: { type: 'button' } });
    cancelar.addEventListener('click', () => dialog.close());

    dialog.append(elemento('form', { attrs: { method: 'dialog' } },
      elemento('h2', { texto: 'Como deseja finalizar?' }),
      elemento('p', { classe: 'modal-dica', texto: `${tarefa}. ${quem}` }),
      opcao('MINHA', 'Finalizar só a minha parte',
        'Você já fez a sua parte; os outros continuam com a deles e a tarefa segue aberta.', ''),
      opcao('TODOS', 'Finalizar para todos',
        'A tarefa está resolvida: encerra para todos os responsáveis, sem esperar os demais.', 'opcao-todos'),
      elemento('div', { classe: 'admin-form-acoes' }, cancelar)));

    document.body.append(dialog);
    dialog.addEventListener('close', () => { dialog.remove(); resolver(escolha); });
    dialog.showModal();
  });
}
