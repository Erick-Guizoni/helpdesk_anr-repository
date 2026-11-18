// Tela 3 — Criar tarefa (modal aberto pelo botão fixo "Criar tarefa").
//
// Coluna da esquerda: nome, destinos (setor → assunto → responsáveis em chips),
//                     prioridade, datas e recorrência.
// Coluna da direita:  descrição, checklists (várias, com nome) e anexos.
// "Copiar de outra tarefa" preenche tudo a partir de uma tarefa existente.
// O servidor valida tudo de novo; aqui as regras só ajudam a preencher.

import { requisitar } from '/js/api.js';
import { elemento, toast, hojeLocal, formatarTamanho, somarDias } from '/js/ui.js';

const LIMITE_ANEXO = 25 * 1024 * 1024;

let catalogoCache = null;

export async function catalogo() {
  catalogoCache ??= await requisitar('/api/tarefas/catalogo');
  return catalogoCache;
}

function campo(rotulo, controle, classe = '') {
  return elemento('label', { classe: `campo ${classe}`.trim() },
    elemento('span', { texto: rotulo }), controle);
}

function opcoes(select, itens, vazio) {
  select.replaceChildren(
    elemento('option', { texto: vazio, attrs: { value: '' } }),
    ...itens.map((item) => elemento('option', { texto: item.nome, attrs: { value: item.id } })));
}

// Quem pode receber: mesmo setor; se o assunto é só de gestores, só gestores;
// se o assunto exige vínculo, só quem está vinculado a ele.
// Perfil coringa (ex.: GESTORES GERAL) aparece em qualquer setor e assunto.
function elegiveis({ usuarios }, setorId, assunto) {
  const mapa = new Map();
  for (const u of usuarios) {
    if (!u.coringa) {
      if (u.setor_id !== setorId) continue;
      if (assunto?.somente_gestor && !u.gestor) continue;
      if (assunto && !assunto.permite_responsavel_livre && u.assunto_id !== assunto.id) continue;
    }
    mapa.set(u.id, u.nome);
  }
  return [...mapa].map(([id, nome]) => ({ id, nome })).sort((a, b) => a.nome.localeCompare(b.nome));
}

export function criarDestino(dados, numero, aoRemover, ignorar = new Set()) {
  const setor = elemento('select', { attrs: { required: true, 'aria-label': 'Setor' } });
  const assunto = elemento('select', { attrs: { required: true, disabled: true, 'aria-label': 'Assunto' } });
  const assuntoLivre = elemento('input', {
    attrs: { maxlength: '150', placeholder: 'Descreva o assunto', 'aria-label': 'Assunto livre' }
  });
  const campoLivre = campo('Qual assunto? *', assuntoLivre);
  campoLivre.hidden = true;

  const chips = elemento('div', { classe: 'chips-responsaveis', attrs: { role: 'group', 'aria-label': 'Responsáveis' } },
    elemento('p', { classe: 'dica-chips', texto: 'Escolha o setor e o assunto para ver quem pode receber.' }));

  const remover = elemento('button', {
    classe: 'link-acao', texto: 'Remover', attrs: { type: 'button', 'aria-label': `Remover destino ${numero}` }
  });
  remover.addEventListener('click', aoRemover);

  opcoes(setor, dados.setores, 'Selecione o setor…');

  const bloco = elemento('fieldset', { classe: 'destino' },
    elemento('legend', {}, elemento('span', { texto: `Destino ${numero}` }), numero > 1 ? remover : null),
    elemento('div', { classe: 'destino-linha' },
      campo('Setor *', setor),
      campo('Assunto *', assunto)),
    campoLivre,
    elemento('div', { classe: 'campo' }, elemento('span', { texto: 'Responsáveis *' }), chips));

  const escolhidos = new Set();

  function assuntoAtual() {
    return dados.assuntos.find((a) => String(a.id) === assunto.value) ?? null;
  }

  function desenharChips() {
    const setorId = Number(setor.value);
    const atual = assuntoAtual();
    if (!setorId || !atual) {
      chips.replaceChildren(elemento('p', {
        classe: 'dica-chips', texto: 'Escolha o setor e o assunto para ver quem pode receber.'
      }));
      return;
    }

    const pessoas = elegiveis(dados, setorId, atual).filter((p) => !ignorar.has(p.id));
    for (const id of [...escolhidos]) {
      if (!pessoas.some((p) => p.id === id)) escolhidos.delete(id);
    }

    if (!pessoas.length) {
      chips.replaceChildren(elemento('p', {
        classe: 'dica-chips aviso-chips',
        texto: 'Ninguém habilitado para este assunto. Peça ao administrador para vincular responsáveis.'
      }));
      return;
    }

    chips.replaceChildren(...pessoas.map((pessoa) => {
      const chip = elemento('button', {
        classe: `chip-escolha${escolhidos.has(pessoa.id) ? ' escolhido' : ''}`,
        texto: pessoa.nome,
        attrs: { type: 'button', 'aria-pressed': String(escolhidos.has(pessoa.id)) }
      });
      chip.addEventListener('click', () => {
        if (escolhidos.has(pessoa.id)) escolhidos.delete(pessoa.id); else escolhidos.add(pessoa.id);
        chip.classList.toggle('escolhido', escolhidos.has(pessoa.id));
        chip.setAttribute('aria-pressed', String(escolhidos.has(pessoa.id)));
      });
      return chip;
    }));
  }

  setor.addEventListener('change', () => {
    const doSetor = dados.assuntos.filter((a) => String(a.setor_id) === setor.value);
    opcoes(assunto, doSetor, setor.value ? 'Selecione o assunto…' : 'Escolha o setor primeiro');
    assunto.disabled = !setor.value;
    campoLivre.hidden = true;
    escolhidos.clear();
    desenharChips();
  });

  assunto.addEventListener('change', () => {
    const atual = assuntoAtual();
    campoLivre.hidden = !atual?.permite_responsavel_livre;
    assuntoLivre.required = !campoLivre.hidden;
    if (campoLivre.hidden) assuntoLivre.value = '';
    desenharChips();
  });

  opcoes(assunto, [], 'Escolha o setor primeiro');

  // Usado ao copiar outra tarefa. Quem não pode mais receber fica de fora.
  bloco.preencher = ({ setor_id, assunto_id, assunto_livre, usuario_ids }) => {
    setor.value = String(setor_id ?? '');
    setor.dispatchEvent(new Event('change'));
    assunto.value = String(assunto_id ?? '');
    assunto.dispatchEvent(new Event('change'));
    if (!campoLivre.hidden) assuntoLivre.value = assunto_livre ?? '';
    for (const id of usuario_ids ?? []) escolhidos.add(Number(id));
    desenharChips();
    return [...escolhidos].length;
  };

  bloco.lerDestino = () => {
    const atual = assuntoAtual();
    if (!setor.value || !atual) throw new Error(`Destino ${numero}: escolha setor e assunto.`);
    if (atual.permite_responsavel_livre && !assuntoLivre.value.trim()) {
      throw new Error(`Destino ${numero}: descreva o assunto.`);
    }
    if (!escolhidos.size) throw new Error(`Destino ${numero}: escolha pelo menos um responsável.`);
    return {
      setor_id: Number(setor.value),
      assunto_id: atual.id,
      assunto_livre: atual.permite_responsavel_livre ? assuntoLivre.value.trim() : '',
      usuario_ids: [...escolhidos]
    };
  };

  return bloco;
}

function grupoOpcoes(nome, itens, marcado) {
  return elemento('div', { classe: 'opcoes-radio', attrs: { role: 'radiogroup' } },
    ...itens.map(([valor, rotulo]) => {
      const radio = elemento('input', { attrs: { type: 'radio', name: nome, value: valor } });
      radio.checked = valor === marcado;
      return elemento('label', {}, radio, elemento('span', { texto: rotulo }));
    }));
}

// Texto da descrição gravada (escapada, com <br>) de volta para texto simples.
function textoDescricao(html) {
  const conversor = document.createElement('textarea');
  conversor.innerHTML = String(html || '').replace(/<br\s*\/?>/gi, '\n');
  return conversor.value.trim();
}

// copiarDe: dados de GET /api/tarefas/:id para já abrir preenchido.
export async function abrirCriarTarefa({ copiarDe = null } = {}) {
  if (document.querySelector('#modal-criar-tarefa')) return;
  const dados = await catalogo();

  const dialog = elemento('dialog', { classe: 'modal-criar', attrs: { id: 'modal-criar-tarefa' } });

  // ---------- Campos principais ----------
  const titulo = elemento('input', {
    attrs: { maxlength: '180', required: true, placeholder: 'Ex.: Solicitar assinatura de contrato' }
  });

  const listaDestinos = elemento('div', { classe: 'lista-destinos' });
  const maisDestino = elemento('button', {
    classe: 'link-acao', texto: '+ Enviar também para outro setor', attrs: { type: 'button' }
  });

  function renumerar() {
    [...listaDestinos.children].forEach((bloco, i) => {
      bloco.querySelector('legend span').textContent = `Destino ${i + 1}`;
    });
  }

  function adicionarDestino() {
    if (listaDestinos.children.length >= 20) return;
    const bloco = criarDestino(dados, listaDestinos.children.length + 1, () => {
      bloco.remove();
      renumerar();
    });
    listaDestinos.append(bloco);
  }
  maisDestino.addEventListener('click', adicionarDestino);
  adicionarDestino();

  const prioridade = grupoOpcoes('prioridade', [['NORMAL', 'Normal'], ['URGENTE', 'Urgente']], 'NORMAL');
  prioridade.classList.add('prioridade');
  const dicaUrgente = elemento('p', {
    classe: 'dica-urgente',
    texto: 'Urgente: o responsável tem 5 minutos para resolver depois de abrir, e o gestor é avisado aos 2.'
  });
  dicaUrgente.hidden = true;
  prioridade.addEventListener('change', () => {
    dicaUrgente.hidden = prioridade.querySelector('input:checked').value !== 'URGENTE';
  });

  const dataInicio = elemento('input', { attrs: { type: 'date', value: hojeLocal() } });
  const vencimento = elemento('input', { attrs: { type: 'date', min: hojeLocal() } });
  dataInicio.addEventListener('change', () => { vencimento.min = dataInicio.value || hojeLocal(); });

  // ---------- Recorrência ----------
  const frequencia = elemento('select', { attrs: { 'aria-label': 'Repetir' } },
    ...[['', 'Não repetir'], ['DIARIA', 'Todo dia'], ['SEMANAL', 'Toda semana'],
      ['MENSAL', 'Todo mês'], ['ANUAL', 'Todo ano']]
      .map(([valor, texto]) => elemento('option', { texto, attrs: { value: valor } })));
  const intervalo = elemento('input', { attrs: { type: 'number', min: '1', max: '365', value: '1', 'aria-label': 'A cada' } });
  const unidade = elemento('span', { classe: 'unidade' });
  const modo = grupoOpcoes('modo', [
    ['POR_DATA', 'Na data, mesmo que a anterior esteja aberta'],
    ['AO_CONCLUIR', 'Só depois que a anterior for concluída']
  ], 'POR_DATA');
  const termino = grupoOpcoes('termino', [['nunca', 'Nunca'], ['data', 'Em'], ['vezes', 'Depois de']], 'nunca');
  const terminaEm = elemento('input', { attrs: { type: 'date', disabled: true, 'aria-label': 'Termina em' } });
  const vezes = elemento('input', { attrs: { type: 'number', min: '2', max: '1000', value: '12', disabled: true, 'aria-label': 'Número de vezes' } });
  termino.querySelector('[value=data]').closest('label').append(terminaEm);
  termino.querySelector('[value=vezes]').closest('label').append(vezes, elemento('span', { texto: 'vezes' }));
  termino.addEventListener('change', () => {
    const escolha = termino.querySelector('input:checked').value;
    terminaEm.disabled = escolha !== 'data';
    vezes.disabled = escolha !== 'vezes';
  });

  const detalhesRecorrencia = elemento('div', { classe: 'recorrencia-detalhes' },
    elemento('div', { classe: 'recorrencia-linha' },
      elemento('span', { texto: 'A cada' }), intervalo, unidade),
    elemento('div', { classe: 'campo' }, elemento('span', { texto: 'Criar a próxima' }), modo),
    elemento('div', { classe: 'campo' }, elemento('span', { texto: 'Termina' }), termino));
  detalhesRecorrencia.hidden = true;

  frequencia.addEventListener('change', () => {
    detalhesRecorrencia.hidden = !frequencia.value;
    unidade.textContent = { DIARIA: 'dia(s)', SEMANAL: 'semana(s)', MENSAL: 'mês(es)', ANUAL: 'ano(s)' }[frequencia.value] ?? '';
  });

  const blocoRecorrencia = elemento('section', { classe: 'bloco-recorrencia' },
    campo('Repetir', frequencia), detalhesRecorrencia);

  // ---------- Coluna direita ----------
  const descricao = elemento('textarea', {
    attrs: { rows: '7', maxlength: '20000', placeholder: 'Descreva o que precisa ser feito. Prints podem ser colados aqui (Ctrl+V).' }
  });

  // ---------- Checklists ----------
  // A primeira é a checklist padrão (sem nome). "+ Nova checklist" cria outra
  // com nome, ex.: "Checklist Erick", cada uma com seus itens.
  const gruposChecklist = [];
  const areaChecklist = elemento('div', { classe: 'checklists-criar' });
  const maisChecklist = elemento('button', {
    classe: 'link-acao', texto: '+ Nova checklist com nome', attrs: { type: 'button' }
  });

  function totalItens() {
    return gruposChecklist.reduce((soma, g) => soma + g.itens.length, 0);
  }

  function criarGrupoChecklist({ nome = '', itens = [], comNome = false } = {}) {
    const grupo = { nome, itens: [...itens], comNome };
    gruposChecklist.push(grupo);

    const lista = elemento('ul', { classe: 'lista-checklist' });
    const novo = elemento('input', {
      attrs: { maxlength: '255', placeholder: 'Adicionar item e Enter', 'aria-label': 'Novo item do checklist' }
    });
    const campoNome = elemento('input', {
      classe: 'checklist-nome',
      attrs: { maxlength: '80', value: nome, placeholder: 'Nome da checklist (ex.: Checklist Erick)', 'aria-label': 'Nome da checklist' }
    });
    campoNome.addEventListener('input', () => { grupo.nome = campoNome.value; });

    const remover = elemento('button', {
      classe: 'link-acao', texto: 'Remover checklist', attrs: { type: 'button' }
    });

    const bloco = elemento('div', { classe: 'checklist-criar-grupo' },
      comNome ? elemento('div', { classe: 'checklist-criar-topo' }, campoNome, remover) : null,
      lista, novo);

    remover.addEventListener('click', () => {
      gruposChecklist.splice(gruposChecklist.indexOf(grupo), 1);
      bloco.remove();
    });

    function desenhar() {
      lista.replaceChildren(...grupo.itens.map((texto, i) => {
        const tirar = elemento('button', { texto: '×', attrs: { type: 'button', 'aria-label': `Remover ${texto}` } });
        tirar.addEventListener('click', () => { grupo.itens.splice(i, 1); desenhar(); });
        return elemento('li', {}, elemento('span', { texto }), tirar);
      }));
    }

    novo.addEventListener('keydown', (evento) => {
      if (evento.key !== 'Enter') return;
      evento.preventDefault();
      const texto = novo.value.trim();
      if (!texto || totalItens() >= 100) return;
      grupo.itens.push(texto);
      novo.value = '';
      desenhar();
    });

    grupo.pendente = () => {
      const texto = novo.value.trim();
      if (texto) { grupo.itens.push(texto); novo.value = ''; desenhar(); }
    };

    desenhar();
    areaChecklist.append(bloco);
    return { bloco, campoNome };
  }

  function limparChecklists() {
    gruposChecklist.length = 0;
    areaChecklist.replaceChildren();
  }

  maisChecklist.addEventListener('click', () => {
    criarGrupoChecklist({ comNome: true }).campoNome.focus();
  });
  criarGrupoChecklist();

  function lerChecklist() {
    const itens = [];
    for (const grupo of gruposChecklist) {
      grupo.pendente();
      const nome = grupo.comNome ? grupo.nome.trim() : '';
      if (grupo.comNome && grupo.itens.length && !nome) {
        throw new Error('Dê um nome para cada checklist (ou remova a que não tem nome).');
      }
      for (const texto of grupo.itens) itens.push(nome ? { texto, grupo: nome } : texto);
    }
    return itens;
  }

  const arquivos = [];
  const listaArquivos = elemento('ul', { classe: 'lista-anexos-novos' });
  const seletor = elemento('input', { attrs: { type: 'file', multiple: true, hidden: true } });
  const anexar = elemento('button', { classe: 'link-acao', texto: '+ Anexar arquivos', attrs: { type: 'button' } });
  anexar.addEventListener('click', () => seletor.click());

  function desenharArquivos() {
    listaArquivos.replaceChildren(...arquivos.map((arquivo, i) => {
      const remover = elemento('button', { texto: '×', attrs: { type: 'button', 'aria-label': `Remover ${arquivo.name}` } });
      remover.addEventListener('click', () => {
        arquivos.splice(i, 1);
        // Tira da descrição a marca do print removido.
        descricao.value = descricao.value.split(`[imagem: ${arquivo.name}]\n`).join('')
          .split(`[imagem: ${arquivo.name}]`).join('');
        desenharArquivos();
      });
      const miniatura = arquivo.type.startsWith('image/')
        ? elemento('img', { classe: 'miniatura-anexo', attrs: { src: URL.createObjectURL(arquivo), alt: '' } })
        : null;
      return elemento('li', {}, miniatura, elemento('span', { texto: arquivo.name }),
        elemento('small', { texto: formatarTamanho(arquivo.size) }), remover);
    }));
  }

  // ---------- Colar imagem (print) na descrição ----------
  // A imagem vira um anexo e no texto fica uma marca [imagem: print-N.png];
  // o detalhe da tarefa troca a marca pela imagem.
  let prints = 0;
  descricao.addEventListener('paste', (evento) => {
    const imagens = [...(evento.clipboardData?.items ?? [])]
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter(Boolean);
    if (!imagens.length) return;
    evento.preventDefault();

    const marcas = [];
    for (const imagem of imagens) {
      if (imagem.size > LIMITE_ANEXO) {
        toast('Imagem grande demais', { tipo: 'erro', detalhe: 'A imagem colada passa de 25 MB.' });
        continue;
      }
      const extensao = (imagem.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
      const nome = `print-${++prints}.${extensao}`;
      arquivos.push(new File([imagem], nome, { type: imagem.type }));
      marcas.push(`[imagem: ${nome}]`);
    }
    if (!marcas.length) return;

    const inicio = descricao.selectionStart;
    const fim = descricao.selectionEnd;
    const antes = descricao.value.slice(0, inicio);
    const texto = (antes && !antes.endsWith('\n') ? '\n' : '') + marcas.join('\n') + '\n';
    descricao.setRangeText(texto, inicio, fim, 'end');
    descricao.dispatchEvent(new Event('input', { bubbles: true }));
    desenharArquivos();
  });

  seletor.addEventListener('change', () => {
    for (const arquivo of seletor.files) {
      if (arquivo.size > LIMITE_ANEXO) {
        toast('Arquivo grande demais', { tipo: 'erro', detalhe: `${arquivo.name} passa de 25 MB.` });
      } else {
        arquivos.push(arquivo);
      }
    }
    seletor.value = '';
    desenharArquivos();
  });

  // ---------- Copiar de outra tarefa ----------
  const sugestoes = elemento('datalist', { attrs: { id: 'tarefas-para-copiar' } });
  const campoCopiar = elemento('input', {
    attrs: {
      list: 'tarefas-para-copiar', autocomplete: 'off',
      placeholder: 'Nº da tarefa (ex.: 152) ou escolha da lista',
      'aria-label': 'Tarefa para copiar'
    }
  });
  const botaoCopiar = elemento('button', { classe: 'botao-secundario', texto: 'Copiar', attrs: { type: 'button' } });
  const barraCopiar = elemento('div', { classe: 'copiar-de' },
    elemento('span', { classe: 'copiar-rotulo', texto: 'Copiar de outra tarefa' }),
    campoCopiar, botaoCopiar, sugestoes);

  // Sugestões: as últimas que criei e as últimas que recebi.
  Promise.all([
    requisitar('/api/tarefas/caixa?caixa=enviadas&filtro=tudo').catch(() => ({ itens: [] })),
    requisitar('/api/tarefas/caixa?caixa=recebidas&filtro=tudo').catch(() => ({ itens: [] }))
  ]).then(([enviadas, recebidas]) => {
    const vistas = new Set();
    for (const item of [...enviadas.itens, ...recebidas.itens]) {
      if (vistas.has(item.tarefa_id)) continue;
      vistas.add(item.tarefa_id);
      sugestoes.append(elemento('option', { attrs: { value: `#${item.tarefa_id} — ${item.titulo}` } }));
    }
  });

  function preencher(dados) {
    const { tarefa, destinos, checklist } = dados;
    titulo.value = tarefa.titulo;
    descricao.value = textoDescricao(tarefa.descricao_html);
    prioridade.querySelector(`input[value="${tarefa.prioridade}"]`).checked = true;
    prioridade.dispatchEvent(new Event('change'));

    // Datas: começa hoje e mantém a mesma distância até o vencimento.
    dataInicio.value = hojeLocal();
    vencimento.min = hojeLocal();
    vencimento.value = '';
    if (tarefa.vencimento) {
      const base = tarefa.data_inicio ?? tarefa.criado_em?.slice(0, 10);
      const dias = base
        ? Math.max(0, Math.round((new Date(tarefa.vencimento) - new Date(base)) / 864e5))
        : 0;
      vencimento.value = somarDias(hojeLocal(), dias);
    }

    // Destinos e responsáveis (só quem continua com a tarefa).
    listaDestinos.replaceChildren();
    let semResponsavel = 0;
    for (const destino of destinos) {
      adicionarDestino();
      const bloco = listaDestinos.lastElementChild;
      const usuarios = destino.responsaveis
        .filter((p) => !['ENCAMINHADA', 'CANCELADA'].includes(p.status))
        .map((p) => p.usuario_id);
      if (!bloco.preencher({ ...destino, usuario_ids: usuarios })) semResponsavel++;
    }
    if (!listaDestinos.children.length) adicionarDestino();

    // Checklists com os mesmos nomes, todos os itens desmarcados.
    limparChecklists();
    const porGrupo = new Map();
    for (const item of checklist) {
      const nome = item.grupo ?? '';
      if (!porGrupo.has(nome)) porGrupo.set(nome, []);
      porGrupo.get(nome).push(item.texto);
    }
    if (!porGrupo.has('')) criarGrupoChecklist();
    for (const [nome, itens] of porGrupo) {
      criarGrupoChecklist({ nome, itens, comNome: Boolean(nome) });
    }

    campoCopiar.value = `#${tarefa.id} — ${tarefa.titulo}`;
    toast(`Copiado da tarefa #${tarefa.id}`, {
      detalhe: semResponsavel
        ? 'Revise os campos. Algum responsável não pode mais receber: escolha de novo.'
        : 'Revise e ajuste o que precisar. Anexos e recorrência não são copiados.',
      duracao: 5000
    });
    titulo.focus();
    titulo.select();
  }

  async function copiar() {
    const numero = Number(campoCopiar.value.trim().replace(/^#/, '').split(/\s/)[0]);
    if (!Number.isSafeInteger(numero) || numero <= 0) {
      mensagem.textContent = 'Informe o número da tarefa para copiar.';
      return;
    }
    botaoCopiar.disabled = true;
    mensagem.textContent = '';
    try {
      preencher(await requisitar(`/api/tarefas/${numero}`));
    } catch (erro) {
      mensagem.textContent = `Não foi possível copiar: ${erro.message}`;
    } finally {
      botaoCopiar.disabled = false;
    }
  }
  botaoCopiar.addEventListener('click', copiar);
  campoCopiar.addEventListener('keydown', (evento) => {
    if (evento.key === 'Enter') { evento.preventDefault(); copiar(); }
  });

  // ---------- Montagem ----------
  const mensagem = elemento('p', { classe: 'detalhe-erro', attrs: { role: 'alert' } });
  const fechar = elemento('button', { classe: 'detalhe-fechar', texto: '×', attrs: { type: 'button', 'aria-label': 'Fechar' } });
  const cancelar = elemento('button', { classe: 'botao-secundario', texto: 'Cancelar', attrs: { type: 'button' } });
  const salvar = elemento('button', { classe: 'botao-acao botao-finalizar', texto: 'Criar tarefa', attrs: { type: 'submit' } });

  const form = elemento('form', { classe: 'form-criar' },
    elemento('header', { classe: 'modal-reuniao-topo' }, elemento('h2', { texto: 'Criar tarefa' }), fechar),
    barraCopiar,
    elemento('div', { classe: 'criar-grade' },
      elemento('div', { classe: 'criar-coluna' },
        campo('Nome da tarefa *', titulo),
        elemento('section', { classe: 'criar-secao' },
          elemento('h3', { texto: 'Para quem vai' }), listaDestinos, maisDestino),
        elemento('section', { classe: 'criar-secao' },
          elemento('h3', { texto: 'Prioridade e prazo' }),
          prioridade, dicaUrgente,
          elemento('div', { classe: 'destino-linha' },
            campo('Data inicial', dataInicio), campo('Vencimento', vencimento))),
        blocoRecorrencia),
      elemento('div', { classe: 'criar-coluna' },
        // Lembrete do ditado do Windows (Win + H funciona em qualquer campo de texto).
        elemento('p', { classe: 'dica-ditado' },
          '🎤 Se está usando computador e tem microfone, pode ditar em vez de digitar: ',
          'clique no campo e aperte ',
          elemento('kbd', { texto: 'Windows' }), ' + ', elemento('kbd', { texto: 'H' }), '.'),
        campo('Descrição', descricao),
        elemento('section', { classe: 'criar-secao' },
          elemento('h3', { texto: 'Checklist' }), areaChecklist, maisChecklist),
        elemento('section', { classe: 'criar-secao' },
          elemento('h3', { texto: 'Anexos' }), listaArquivos, anexar, seletor))),
    mensagem,
    elemento('footer', { classe: 'modal-acoes' }, cancelar, salvar));

  dialog.append(form);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove());
  fechar.addEventListener('click', () => dialog.close());
  cancelar.addEventListener('click', () => dialog.close());

  form.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    mensagem.textContent = '';

    let corpo;
    try {
      corpo = {
        titulo: titulo.value.trim(),
        descricao: descricao.value,
        prioridade: prioridade.querySelector('input:checked').value,
        data_inicio: dataInicio.value || null,
        vencimento: vencimento.value || null,
        destinos: [...listaDestinos.children].map((bloco) => bloco.lerDestino()),
        checklist: lerChecklist(),
        recorrencia: null
      };

      if (frequencia.value) {
        const escolha = termino.querySelector('input:checked').value;
        corpo.recorrencia = {
          frequencia: frequencia.value,
          intervalo: Number(intervalo.value) || 1,
          modo: modo.querySelector('input:checked').value,
          termina_em: escolha === 'data' ? terminaEm.value || null : null,
          max_ocorrencias: escolha === 'vezes' ? Number(vezes.value) : null
        };
        if (escolha === 'data' && !terminaEm.value) throw new Error('Informe a data de término da recorrência.');
      }
    } catch (erro) {
      mensagem.textContent = erro.message;
      return;
    }

    salvar.disabled = true;
    try {
      const { id } = await requisitar('/api/tarefas', { method: 'POST', body: JSON.stringify(corpo) });

      // Anexos vão depois que a tarefa existe.
      let falhas = 0;
      for (const [i, arquivo] of arquivos.entries()) {
        salvar.textContent = `Enviando anexo ${i + 1} de ${arquivos.length}…`;
        try {
          await requisitar(`/api/tarefas/${id}/anexos`, {
            method: 'POST',
            body: arquivo,
            headers: {
              'Content-Type': 'application/octet-stream',
              'X-Nome-Arquivo': encodeURIComponent(arquivo.name),
              'X-Tipo-Arquivo': arquivo.type || 'application/octet-stream'
            }
          });
        } catch {
          falhas++;
        }
      }

      dialog.close();
      toast(`Tarefa #${id} criada`, {
        tipo: falhas ? 'erro' : 'sucesso',
        detalhe: falhas ? `${falhas} anexo(s) não foram enviados. Anexe pelo detalhe da tarefa.` : corpo.titulo,
        aoClicar: async () => (await import('/js/detalhe-tarefa.js')).abrirDetalheTarefa(id)
      });
    } catch (erro) {
      mensagem.textContent = erro.message;
      salvar.disabled = false;
      salvar.textContent = 'Criar tarefa';
    }
  });

  dialog.showModal();
  if (copiarDe) preencher(copiarDe);
  else titulo.focus();
}
