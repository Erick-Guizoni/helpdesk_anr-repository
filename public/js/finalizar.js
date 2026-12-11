// Diálogos de finalizar, reabrir e remover pessoa da tarefa.

import { elemento } from '/js/ui.js';

export function perguntarFinalizacao({ tarefa, outros = 0, nomes = [] }) {
  // Sempre pede a descrição do que foi feito (fica no histórico). Com outros
  // responsáveis em aberto, também pergunta: só a minha parte ou para todos.
  // Devolve { escopo: 'MINHA' | 'TODOS', descricao } ou null (cancelou).
  return new Promise((resolver) => {
    const dialog = elemento('dialog', { classe: 'modal-pequeno modal-finalizar modal-reabrir' });
    let resposta = null;
    let escolha = 'MINHA';

    const descricao = elemento('textarea', {
      attrs: {
        rows: '3', maxlength: '1000', required: true,
        placeholder: 'Ex.: troquei o toner e testei a impressão; nota lançada no sistema.'
      }
    });
    const erro = elemento('p', { classe: 'detalhe-erro', attrs: { role: 'alert' } });

    const opcoes = [];
    const opcao = (valor, titulo, texto, classe) => {
      const botao = elemento('button', {
        classe: `opcao-finalizar ${classe}`,
        attrs: { type: 'button', value: valor, 'aria-pressed': String(valor === escolha) }
      }, elemento('strong', { texto: titulo }), elemento('span', { texto }));
      botao.addEventListener('click', () => {
        escolha = valor;
        for (const o of opcoes) o.setAttribute('aria-pressed', String(o.value === escolha));
      });
      opcoes.push(botao);
      return botao;
    };

    const quem = nomes.length
      ? `Ainda em aberto com: ${nomes.join(', ')}.`
      : `Mais ${outros} ${outros === 1 ? 'pessoa está' : 'pessoas estão'} com a parte em aberto.`;

    const cancelar = elemento('button', { classe: 'botao-secundario', texto: 'Cancelar', attrs: { type: 'button' } });
    const confirmar = elemento('button', { classe: 'botao-acao botao-finalizar', texto: 'Finalizar', attrs: { type: 'submit' } });
    cancelar.addEventListener('click', () => dialog.close());

    const form = elemento('form', {},
      elemento('h2', { texto: outros ? 'Como deseja finalizar?' : 'Finalizar tarefa' }),
      elemento('p', { classe: 'modal-dica', texto: outros ? `${tarefa}. ${quem}` : `${tarefa}. Se precisar refazer depois, use "Reabrir".` }),
      outros ? opcao('MINHA', 'Finalizar só a minha parte',
        'Você já fez a sua parte; os outros continuam com a deles e a tarefa segue aberta.', '') : null,
      outros ? opcao('TODOS', 'Finalizar para todos',
        'A tarefa está resolvida: encerra para todos os responsáveis, sem esperar os demais.', 'opcao-todos') : null,
      elemento('label', { classe: 'campo-reabrir' },
        elemento('span', { texto: 'O que foi feito? (obrigatório)' }), descricao),
      erro,
      elemento('div', { classe: 'modal-acoes' }, cancelar, confirmar));

    form.addEventListener('submit', (evento) => {
      evento.preventDefault();
      const texto = descricao.value.replace(/\s+/g, ' ').trim();
      if (texto.length < 3) { erro.textContent = 'Descreva em poucas palavras o que foi feito.'; descricao.focus(); return; }
      resposta = { escopo: escolha, descricao: texto };
      dialog.close();
    });

    dialog.append(form);
    document.body.append(dialog);
    dialog.addEventListener('close', () => { dialog.remove(); resolver(resposta); });
    dialog.showModal();
    descricao.focus();
  });
}

// Reabrir uma parte já concluída (ex.: surgiu informação nova e é preciso
// refazer). Pede o motivo, que vai para o histórico e para o aviso.
// Devolve o motivo (texto) ou null (cancelou).
export function perguntarReabertura({ tarefa }) {
  return new Promise((resolver) => {
    const dialog = elemento('dialog', { classe: 'modal-pequeno modal-finalizar modal-reabrir' });
    let resposta = null;

    const motivo = elemento('textarea', {
      attrs: {
        rows: '3', maxlength: '500', required: true,
        placeholder: 'Ex.: chegou a nota corrigida, o valor mudou e preciso refazer o lançamento.'
      }
    });
    const erro = elemento('p', { classe: 'detalhe-erro', attrs: { role: 'alert' } });
    const cancelar = elemento('button', { classe: 'botao-secundario', texto: 'Cancelar', attrs: { type: 'button' } });
    const confirmar = elemento('button', { classe: 'botao-acao', texto: 'Reabrir tarefa', attrs: { type: 'submit' } });
    cancelar.addEventListener('click', () => dialog.close());

    const form = elemento('form', {},
      elemento('h2', { texto: 'Reabrir tarefa' }),
      elemento('p', {
        classe: 'modal-dica',
        texto: `${tarefa}. Sua parte volta para "Em andamento". Quem criou e os outros responsáveis são avisados.`
      }),
      elemento('label', { classe: 'campo-reabrir' }, elemento('span', { texto: 'Motivo' }), motivo),
      erro,
      elemento('div', { classe: 'modal-acoes' }, cancelar, confirmar));

    form.addEventListener('submit', (evento) => {
      evento.preventDefault();
      const texto = motivo.value.replace(/\s+/g, ' ').trim();
      if (texto.length < 3) { erro.textContent = 'Conte em poucas palavras por que vai reabrir.'; motivo.focus(); return; }
      resposta = texto;
      dialog.close();
    });

    dialog.append(form);
    document.body.append(dialog);
    dialog.addEventListener('close', () => { dialog.remove(); resolver(resposta); });
    dialog.showModal();
    motivo.focus();
  });
}

// Remover uma pessoa da tarefa. Motivo opcional (vai para o histórico e para
// o aviso de quem saiu). Devolve { motivo } ou null (cancelou).
export function perguntarRemocao({ tarefa, pessoa }) {
  return new Promise((resolver) => {
    const dialog = elemento('dialog', { classe: 'modal-pequeno modal-finalizar modal-reabrir' });
    let resposta = null;
    const motivo = elemento('textarea', {
      attrs: { rows: '3', maxlength: '500', placeholder: 'Opcional. Ex.: atribuí por engano.' }
    });
    const cancelar = elemento('button', { classe: 'botao-secundario', texto: 'Cancelar', attrs: { type: 'button' } });
    const confirmar = elemento('button', { classe: 'botao-acao botao-perigo', texto: `Remover ${pessoa}`, attrs: { type: 'submit' } });
    cancelar.addEventListener('click', () => dialog.close());
    const form = elemento('form', {},
      elemento('h2', { texto: 'Remover da tarefa' }),
      elemento('p', {
        classe: 'modal-dica',
        texto: `${pessoa} deixa de ser responsável por ${tarefa} e recebe um aviso. Os outros responsáveis continuam.`
      }),
      elemento('label', { classe: 'campo-reabrir' }, elemento('span', { texto: 'Motivo' }), motivo),
      elemento('div', { classe: 'modal-acoes' }, cancelar, confirmar));
    form.addEventListener('submit', (evento) => {
      evento.preventDefault();
      resposta = { motivo: motivo.value.replace(/\s+/g, ' ').trim() };
      dialog.close();
    });
    dialog.append(form);
    document.body.append(dialog);
    dialog.addEventListener('close', () => { dialog.remove(); resolver(resposta); });
    dialog.showModal();
    motivo.focus();
  });
}

// Mini janela genérica: texto (obrigatório ou não) e, se pedido, uma data
// com a opção "sem data". Devolve { texto, data } ou null (cancelou).
//   comData: { rotulo, valor, permitirVazio, rotuloVazio, min }
export function pedirTextoEData({ titulo, dica, rotulo, placeholder = '', obrigatorio = true,
  botao = 'Salvar', perigo = false, comData = null, valorTexto = '' }) {
  return new Promise((resolver) => {
    const dialog = elemento('dialog', { classe: 'modal-pequeno modal-finalizar modal-reabrir' });
    let resposta = null;

    const texto = elemento('textarea', { attrs: { rows: '3', maxlength: '500', placeholder } });
    texto.value = valorTexto;
    const erro = elemento('p', { classe: 'detalhe-erro', attrs: { role: 'alert' } });

    let data = null;
    let semData = null;
    let blocoData = null;
    if (comData) {
      data = elemento('input', { attrs: { type: 'date', value: comData.valor ?? '', min: comData.min ?? null } });
      blocoData = elemento('div', { classe: 'campo-reabrir' },
        elemento('span', { texto: comData.rotulo }), data);
      if (comData.permitirVazio) {
        semData = elemento('input', { attrs: { type: 'checkbox' } });
        semData.addEventListener('change', () => { data.disabled = semData.checked; });
        blocoData.append(elemento('label', { classe: 'opcao-sem-data' }, semData,
          elemento('span', { texto: comData.rotuloVazio ?? 'Sem data' })));
      }
    }

    const cancelar = elemento('button', { classe: 'botao-secundario', texto: 'Cancelar', attrs: { type: 'button' } });
    const confirmar = elemento('button', {
      classe: perigo ? 'botao-acao botao-perigo' : 'botao-acao', texto: botao, attrs: { type: 'submit' }
    });
    cancelar.addEventListener('click', () => dialog.close());

    const form = elemento('form', {},
      elemento('h2', { texto: titulo }),
      dica ? elemento('p', { classe: 'modal-dica', texto: dica }) : null,
      blocoData,
      elemento('label', { classe: 'campo-reabrir' },
        elemento('span', { texto: obrigatorio ? `${rotulo} (obrigatório)` : rotulo }), texto),
      erro,
      elemento('div', { classe: 'modal-acoes' }, cancelar, confirmar));

    form.addEventListener('submit', (evento) => {
      evento.preventDefault();
      const valor = texto.value.replace(/\s+/g, ' ').trim();
      // comData.textoOpcionalSemData: ao tirar a data, o texto não é exigido.
      const dispensado = comData?.textoOpcionalSemData && semData?.checked;
      if (obrigatorio && !dispensado && valor.length < 3) { erro.textContent = 'Escreva em poucas palavras.'; texto.focus(); return; }
      let dataEscolhida;
      if (comData) {
        dataEscolhida = semData?.checked ? null : (data.value || null);
        if (!semData?.checked && !data.value) { erro.textContent = 'Escolha a data.'; data.focus(); return; }
      }
      resposta = { texto: valor, data: dataEscolhida };
      dialog.close();
    });

    dialog.append(form);
    document.body.append(dialog);
    dialog.addEventListener('close', () => { dialog.remove(); resolver(resposta); });
    dialog.showModal();
    (data ?? texto).focus();
  });
}
