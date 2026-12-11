// @menções na caixa de resposta do detalhe da tarefa.
//
// Ao digitar "@" aparece a lista de quem participa da tarefa (quem criou,
// responsáveis e gestores dos setores). Setas escolhem, Enter ou Tab inserem
// "@Nome Completo", Esc fecha. Ao enviar, vão junto os ids de quem continua
// mencionado no texto; o servidor confere e avisa essas pessoas.
// "@TODOS" (primeira opção da lista) avisa todos os vinculados à tarefa:
// quem criou e os responsáveis. O servidor reconhece no texto.

import { elemento } from '/js/ui.js';

function semAcento(texto) {
  return String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

// Liga o autocompletar a um <textarea>.
// pessoas: [{ id, nome, setor }]. todos: quantos o @TODOS avisa (0 = sem a opção).
// Devolve { mencionados() } com os ids citados no texto.
export function ativarMencoes(campo, pessoas, { todos = 0 } = {}) {
  const opcaoTodos = {
    id: 'todos', nome: 'TODOS', especial: true,
    setor: `Avisa todos os vinculados à tarefa (${todos} ${todos === 1 ? 'pessoa' : 'pessoas'})`
  };
  const lista = elemento('ul', {
    classe: 'mencoes-lista',
    attrs: { role: 'listbox', 'aria-label': 'Pessoas para mencionar' }
  });
  lista.hidden = true;
  campo.setAttribute('aria-autocomplete', 'list');
  campo.after(lista);

  let opcoes = [];
  let ativa = 0;
  let inicioArroba = -1;

  function fechar() {
    lista.hidden = true;
    inicioArroba = -1;
    campo.removeAttribute('aria-activedescendant');
  }

  // Procura um "@termo" logo antes do cursor (termo sem quebra de linha).
  function termoAtual() {
    const ate = campo.selectionStart;
    const antes = campo.value.slice(0, ate);
    const posicao = antes.lastIndexOf('@');
    if (posicao < 0) return null;
    if (posicao > 0 && !/\s|\(/.test(antes[posicao - 1])) return null; // e-mail etc.
    const termo = antes.slice(posicao + 1);
    if (/\n/.test(termo) || termo.length > 40) return null;
    return { posicao, termo };
  }

  function desenhar() {
    lista.replaceChildren(...opcoes.map((pessoa, i) => {
      const item = elemento('li', {
        classe: `${i === ativa ? 'ativa' : ''}${pessoa.especial ? ' mencao-opcao-todos' : ''}`,
        attrs: { role: 'option', id: `mencao-opcao-${pessoa.id}`, 'aria-selected': String(i === ativa) }
      },
      elemento('strong', { texto: pessoa.nome }),
      elemento('small', { texto: pessoa.setor ?? '' }));
      // mousedown para não tirar o foco do campo antes de inserir.
      item.addEventListener('mousedown', (evento) => {
        evento.preventDefault();
        inserir(pessoa);
      });
      return item;
    }));
    if (opcoes[ativa]) campo.setAttribute('aria-activedescendant', `mencao-opcao-${opcoes[ativa].id}`);
  }

  function atualizar() {
    const atual = termoAtual();
    if (!atual) return fechar();
    const termo = semAcento(atual.termo);
    opcoes = pessoas
      .filter((p) => semAcento(p.nome).split(/\s+/).some((parte) => parte.startsWith(termo)) ||
        semAcento(p.nome).startsWith(termo))
      .slice(0, 8);
    if (todos > 0 && 'todos'.startsWith(termo)) opcoes.unshift(opcaoTodos);
    if (!opcoes.length) return fechar();
    inicioArroba = atual.posicao;
    ativa = Math.min(ativa, opcoes.length - 1);
    lista.hidden = false;
    desenhar();
  }

  function inserir(pessoa) {
    const fim = campo.selectionStart;
    const antes = campo.value.slice(0, inicioArroba);
    const depois = campo.value.slice(fim);
    const texto = `@${pessoa.nome} `;
    campo.value = antes + texto + depois.replace(/^ /, '');
    const cursor = antes.length + texto.length;
    campo.setSelectionRange(cursor, cursor);
    fechar();
    campo.focus();
  }

  campo.addEventListener('input', () => { ativa = 0; atualizar(); });
  campo.addEventListener('click', atualizar);
  campo.addEventListener('blur', () => setTimeout(fechar, 150));

  campo.addEventListener('keydown', (evento) => {
    if (lista.hidden) return;
    if (evento.key === 'ArrowDown') {
      evento.preventDefault();
      ativa = (ativa + 1) % opcoes.length;
      desenhar();
    } else if (evento.key === 'ArrowUp') {
      evento.preventDefault();
      ativa = (ativa - 1 + opcoes.length) % opcoes.length;
      desenhar();
    } else if ((evento.key === 'Enter' && !evento.ctrlKey && !evento.metaKey) || evento.key === 'Tab') {
      evento.preventDefault();
      evento.stopImmediatePropagation();
      inserir(opcoes[ativa]);
    } else if (evento.key === 'Escape') {
      evento.preventDefault();
      evento.stopPropagation(); // não fecha o detalhe da tarefa
      fechar();
    }
  });

  return {
    // Ids de quem está citado no texto como "@Nome Completo" (escolhido na lista ou digitado).
    mencionados() {
      const texto = semAcento(campo.value);
      return pessoas
        .filter((p) => texto.includes(`@${semAcento(p.nome)}`))
        .map((p) => p.id);
    },
    limpar() { fechar(); }
  };
}

// Monta o texto de uma resposta com as menções destacadas.
// nomes: todos os nomes mencionáveis; meuNome: destaca mais forte quando sou eu.
export function textoComMencoes(texto, nomes, meuNome) {
  const conhecidos = [...new Set([...nomes.filter(Boolean), 'TODOS'])].sort((a, b) => b.length - a.length);
  if (!conhecidos.length || !texto.includes('@')) return [texto];

  const escapar = (valor) => valor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const padrao = new RegExp(`@(${conhecidos.map(escapar).join('|')})`, 'gi');

  const partes = [];
  let ultimo = 0;
  for (const achado of texto.matchAll(padrao)) {
    if (achado.index > ultimo) partes.push(texto.slice(ultimo, achado.index));
    const ehEu = meuNome && semAcento(achado[1]) === semAcento(meuNome);
    const ehTodos = semAcento(achado[1]) === 'todos';
    partes.push(elemento('span', {
      classe: ehTodos ? 'mencao mencao-todos' : ehEu ? 'mencao mencao-eu' : 'mencao',
      texto: achado[0]
    }));
    ultimo = achado.index + achado[0].length;
  }
  if (ultimo < texto.length) partes.push(texto.slice(ultimo));
  return partes;
}
