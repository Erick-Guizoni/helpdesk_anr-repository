// Campos de recorrência (Repetir, dias da semana, modo, término).
// Usados na criação da tarefa e no "Editar recorrência" do detalhe.
//
//   const campos = camposRecorrencia({ comNaoRepetir: true, inicial: r });
//   form.append(campos.elemento);
//   campos.valor()  -> objeto para a API, ou null ("Não repetir");
//                      lança Error com a mensagem se algo estiver faltando.

import { elemento } from '/js/ui.js';

let contador = 0;
const NOMES_DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function campo(rotulo, controle) {
  return elemento('label', { classe: 'campo' }, elemento('span', { texto: rotulo }), controle);
}

function grupoOpcoes(nome, itens, marcado) {
  return elemento('div', { classe: 'opcoes-radio', attrs: { role: 'radiogroup' } },
    ...itens.map(([valor, rotulo]) => {
      const radio = elemento('input', { attrs: { type: 'radio', name: nome, value: valor } });
      radio.checked = valor === marcado;
      return elemento('label', {}, radio, elemento('span', { texto: rotulo }));
    }));
}

export function camposRecorrencia({ comNaoRepetir = true, inicial = null } = {}) {
  const sufixo = `-${++contador}`;
  const r = inicial ?? {};

  const frequencia = elemento('select', { attrs: { 'aria-label': 'Repetir' } },
    ...[['', 'Não repetir'], ['DIARIA', 'Todo dia'], ['SEMANAL', 'Toda semana'],
      ['MENSAL', 'Todo mês'], ['ANUAL', 'Todo ano']]
      .filter(([valor]) => comNaoRepetir || valor)
      .map(([valor, texto]) => elemento('option', { texto, attrs: { value: valor } })));
  frequencia.value = r.frequencia ?? (comNaoRepetir ? '' : 'DIARIA');

  const intervalo = elemento('input', {
    attrs: { type: 'number', min: '1', max: '365', value: String(r.intervalo ?? 1), 'aria-label': 'A cada' }
  });
  const unidade = elemento('span', { classe: 'unidade' });
  const modo = grupoOpcoes(`modo${sufixo}`, [
    ['POR_DATA', 'Na data, mesmo que a anterior esteja aberta'],
    ['AO_CONCLUIR', 'Só depois que a anterior for concluída']
  ], r.modo ?? 'POR_DATA');

  const terminoInicial = r.termina_em ? 'data' : r.max_ocorrencias ? 'vezes' : 'nunca';
  const termino = grupoOpcoes(`termino${sufixo}`, [['nunca', 'Nunca'], ['data', 'Em'], ['vezes', 'Depois de']], terminoInicial);
  const terminaEm = elemento('input', {
    attrs: { type: 'date', disabled: terminoInicial !== 'data', 'aria-label': 'Termina em', value: r.termina_em ?? '' }
  });
  const vezes = elemento('input', {
    attrs: { type: 'number', min: '2', max: '1000', value: String(r.max_ocorrencias ?? 12),
      disabled: terminoInicial !== 'vezes', 'aria-label': 'Número de vezes' }
  });
  termino.querySelector('[value=data]').closest('label').append(terminaEm);
  termino.querySelector('[value=vezes]').closest('label').append(vezes, elemento('span', { texto: 'vezes' }));
  termino.addEventListener('change', () => {
    const escolha = termino.querySelector('input:checked').value;
    terminaEm.disabled = escolha !== 'data';
    vezes.disabled = escolha !== 'vezes';
  });

  // Dias da semana (só na diária): ex.: desmarcar sábado e domingo.
  const marcados = Array.isArray(r.dias_semana) && r.dias_semana.length
    ? new Set(r.dias_semana.map(Number)) : null;
  const diasSemana = elemento('div', { classe: 'dias-semana', attrs: { role: 'group', 'aria-label': 'Dias da semana' } },
    ...NOMES_DIAS.map((nome, dia) => {
      const caixa = elemento('input', { attrs: { type: 'checkbox', value: String(dia) } });
      caixa.checked = marcados ? marcados.has(dia) : true;
      return elemento('label', { classe: 'dia-semana' }, caixa, elemento('span', { texto: nome }));
    }));
  const atalhoUteis = elemento('button', { classe: 'link-acao', texto: 'Só dias úteis (seg a sex)', attrs: { type: 'button' } });
  atalhoUteis.addEventListener('click', () => {
    for (const caixa of diasSemana.querySelectorAll('input')) caixa.checked = !['0', '6'].includes(caixa.value);
  });
  const linhaDias = elemento('div', { classe: 'campo linha-dias' },
    elemento('span', { texto: 'Repetir nos dias' }), diasSemana, atalhoUteis);
  const linhaIntervalo = elemento('div', { classe: 'recorrencia-linha' },
    elemento('span', { texto: 'A cada' }), intervalo, unidade);

  const detalhes = elemento('div', { classe: 'recorrencia-detalhes' },
    linhaIntervalo, linhaDias,
    elemento('div', { classe: 'campo' }, elemento('span', { texto: 'Criar a próxima' }), modo),
    elemento('div', { classe: 'campo' }, elemento('span', { texto: 'Termina' }), termino));

  function sincronizar() {
    detalhes.hidden = !frequencia.value;
    unidade.textContent = { DIARIA: 'dia(s)', SEMANAL: 'semana(s)', MENSAL: 'mês(es)', ANUAL: 'ano(s)' }[frequencia.value] ?? '';
    // Na diária, escolhe os dias da semana (o "a cada N dias" fica de fora).
    linhaDias.hidden = frequencia.value !== 'DIARIA';
    linhaIntervalo.hidden = frequencia.value === 'DIARIA';
  }
  frequencia.addEventListener('change', sincronizar);
  sincronizar();

  const bloco = elemento('section', { classe: 'bloco-recorrencia' },
    campo('Repetir', frequencia), detalhes);

  function valor() {
    if (!frequencia.value) return null;
    const escolha = termino.querySelector('input:checked').value;
    const dados = {
      frequencia: frequencia.value,
      intervalo: frequencia.value === 'DIARIA' ? 1 : Number(intervalo.value) || 1,
      dias_semana: frequencia.value === 'DIARIA'
        ? [...diasSemana.querySelectorAll('input:checked')].map((c) => Number(c.value))
        : null,
      modo: modo.querySelector('input:checked').value,
      termina_em: escolha === 'data' ? terminaEm.value || null : null,
      max_ocorrencias: escolha === 'vezes' ? Number(vezes.value) : null
    };
    if (escolha === 'data' && !terminaEm.value) throw new Error('Informe a data de término da recorrência.');
    if (dados.dias_semana && !dados.dias_semana.length) throw new Error('Marque pelo menos um dia da semana para repetir.');
    return dados;
  }

  return { elemento: bloco, valor, frequencia };
}
