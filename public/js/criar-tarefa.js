// Tela 3 — Criar tarefa (modal aberto pelo botão fixo "Criar tarefa").
//
// Coluna da esquerda: nome, responsáveis (busca e lista de colaboradores,
//                     igual ao Agendar reunião), prioridade, datas e recorrência.
//                     O servidor agrupa os responsáveis pelo setor de cada um.
// Coluna da direita:  descrição, checklists (várias, com nome) e anexos.
// "Copiar de outra tarefa" preenche tudo a partir de uma tarefa existente.
// O servidor valida tudo de novo; aqui as regras só ajudam a preencher.

import { requisitar } from '/js/api.js';
import { botaoEmojis } from '/js/emojis.js';
import { camposRecorrencia } from '/js/recorrencia-campos.js';
import { barraFormatacao } from '/js/formatacao.js';
import { elemento, toast, hojeLocal, formatarTamanho, somarDias } from '/js/ui.js';
import { normalizar } from '/js/tabela-ordenavel.js';
import { criarSeletorPessoas } from '/js/seletor-pessoas.js';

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
// modelo: abre já marcado "Salvar como tarefa modelo" (aba Gerenciar modelos).
// aoCriar(id): chamado depois de criar.
export async function abrirCriarTarefa({ copiarDe = null, modelo = false, aoCriar = null } = {}) {
  if (document.querySelector('#modal-criar-tarefa')) return;
  const { pessoas } = await requisitar('/api/tarefas/pessoas');

  const dialog = elemento('dialog', { classe: 'modal-criar', attrs: { id: 'modal-criar-tarefa' } });

  // ---------- Campos principais ----------
  const titulo = elemento('input', {
    attrs: { maxlength: '180', required: true, placeholder: 'Ex.: Solicitar assinatura de contrato' }
  });

  // Responsáveis: mesmo seletor do Agendar reunião.
  const responsaveis = criarSeletorPessoas(pessoas, {
    rotulo: 'Colaboradores responsáveis *',
    // Escolheu alguém: some o aviso "escolha pelo menos um".
    aoMudar: (ids) => { if (ids.length && mensagem.textContent.startsWith('Escolha pelo menos')) mensagem.textContent = ''; }
  });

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

  // Urgente não tem vencimento: com data de vencimento, a tarefa é Normal
  // (Urgente fica bloqueado); sem data, Urgente volta a ficar disponível.
  const dicaSemUrgente = elemento('p', {
    classe: 'dica-sem-urgente',
    texto: 'Com data de vencimento a tarefa é Normal. Para marcar Urgente, apague o vencimento.'
  });
  dicaSemUrgente.hidden = true;
  function sincronizarUrgente() {
    const temVencimento = Boolean(vencimento.value);
    const urgente = prioridade.querySelector('input[value="URGENTE"]');
    if (temVencimento && urgente.checked) {
      prioridade.querySelector('input[value="NORMAL"]').checked = true;
      prioridade.dispatchEvent(new Event('change'));
    }
    urgente.disabled = temVencimento;
    urgente.closest('label').classList.toggle('desabilitada', temVencimento);
    urgente.closest('label').title = temVencimento ? 'Tarefa com vencimento não pode ser urgente' : '';
    dicaSemUrgente.hidden = !temVencimento;
  }
  vencimento.addEventListener('input', sincronizarUrgente);
  vencimento.addEventListener('change', sincronizarUrgente);

  // ---------- Recorrência ----------
  const recorrenciaCampos = camposRecorrencia();
  const blocoRecorrencia = recorrenciaCampos.elemento;

  // ---------- Coluna direita ----------
  const descricao = elemento('textarea', {
    attrs: { rows: '7', maxlength: '20000', 'aria-label': 'Descrição', placeholder: 'Descreva o que precisa ser feito. Prints podem ser colados aqui (Ctrl+V).' }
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

  // ---------- Barra do topo: Usar modelo + Copiar tarefa ----------
  // Fica numa linha só. "Usar modelo" abre uma janelinha com a lista de
  // modelos (busca, 6 linhas e rolagem); "Copiar" pega uma tarefa pelo nº.
  const campoCopiar = elemento('input', {
    attrs: {
      autocomplete: 'off', inputmode: 'numeric', maxlength: '9',
      placeholder: 'Nº da tarefa',
      'aria-label': 'Número da tarefa para copiar'
    }
  });
  const botaoCopiar = elemento('button', { classe: 'copiar-botao', texto: 'Copiar', attrs: { type: 'button' } });
  const contadorModelos = elemento('span', { classe: 'botao-modelo-contador', attrs: { hidden: true } });
  const botaoModelo = elemento('button', {
    classe: 'botao-modelo',
    attrs: { type: 'button', title: 'Escolher um modelo para preencher o formulário' }
  }, iconeModelo(), elemento('span', { texto: 'Usar modelo' }), contadorModelos);
  const modeloAplicado = elemento('span', { classe: 'modelo-aplicado', attrs: { hidden: true } });
  const barraAtalhos = elemento('div', { classe: 'criar-atalhos' },
    botaoModelo,
    modeloAplicado,
    elemento('div', { classe: 'copiar-de' },
      elemento('span', { classe: 'copiar-rotulo', texto: 'Copiar tarefa' }),
      elemento('span', { classe: 'copiar-campo' }, elemento('span', { texto: '#', attrs: { 'aria-hidden': 'true' } }), campoCopiar),
      botaoCopiar));

  let modelos = null; // null = ainda carregando
  let modeloEscolhido = null;

  function marcarModeloAplicado(tarefa) {
    modeloEscolhido = tarefa?.id ?? null;
    modeloAplicado.hidden = !tarefa;
    modeloAplicado.textContent = tarefa ? `Modelo: ${tarefa.titulo}` : '';
    modeloAplicado.title = tarefa ? `Formulário preenchido com o modelo #${tarefa.id}` : '';
  }

  function abrirEscolherModelo() {
    const janela = elemento('dialog', { classe: 'modal-escolher-modelo', attrs: { 'aria-label': 'Usar um modelo' } });
    const busca = elemento('input', {
      attrs: { type: 'search', autocomplete: 'off', placeholder: 'Buscar por nome, setor ou nº', 'aria-label': 'Buscar modelo' }
    });
    const contador = elemento('span', { classe: 'escolher-modelo-contador' });
    const lista = elemento('ul', { classe: 'lista-modelos', attrs: { 'aria-label': 'Modelos' } });
    const fecharJanela = elemento('button', { classe: 'detalhe-fechar', texto: '×', attrs: { type: 'button', 'aria-label': 'Fechar' } });
    fecharJanela.addEventListener('click', () => janela.close());
    janela.addEventListener('close', () => { janela.remove(); botaoModelo.focus(); });
    janela.addEventListener('click', (evento) => { if (evento.target === janela) janela.close(); });

    function desenhar() {
      if (modelos === null) {
        lista.replaceChildren(elemento('li', { classe: 'lista-modelos-vazio', texto: 'Carregando modelos...' }));
        return;
      }
      const termo = normalizar(busca.value.trim().replace(/^#/, ''));
      const visiveis = modelos.filter((m) => !termo ||
        normalizar(`${m.id} ${m.titulo} ${m.setores ?? ''}`).includes(termo));
      contador.textContent = visiveis.length === modelos.length
        ? `${modelos.length} modelo${modelos.length === 1 ? '' : 's'}`
        : `${visiveis.length} de ${modelos.length}`;
      if (!visiveis.length) {
        lista.replaceChildren(elemento('li', {
          classe: 'lista-modelos-vazio',
          texto: modelos.length ? 'Nenhum modelo encontrado.' : 'Nenhum modelo cadastrado ainda.'
        }));
        return;
      }
      lista.replaceChildren(...visiveis.map((m) => {
        const destino = m.setores ?? '';
        const botao = elemento('button', {
          classe: `item-modelo${modeloEscolhido === m.id ? ' escolhido' : ''}`,
          attrs: { type: 'button' }
        },
        elemento('span', { classe: 'item-modelo-texto' },
          elemento('span', { classe: 'item-modelo-titulo', texto: m.titulo }),
          elemento('span', { classe: 'item-modelo-destino', texto: destino || 'Sem setor definido' })),
        elemento('span', { classe: 'item-modelo-info' },
          m.itens ? elemento('span', { classe: 'item-modelo-itens', texto: `${m.itens} ${m.itens === 1 ? 'item' : 'itens'}` }) : '',
          elemento('span', { classe: 'item-modelo-numero', texto: `#${m.id}` })));
        botao.addEventListener('click', async () => {
          lista.querySelectorAll('button').forEach((b) => { b.disabled = true; });
          mensagem.textContent = '';
          try {
            const dados = await requisitar(`/api/tarefas/${m.id}`);
            janela.close();
            preencher(dados, { doModelo: true });
          } catch (erro) {
            lista.querySelectorAll('button').forEach((b) => { b.disabled = false; });
            toast('Não foi possível usar o modelo', { tipo: 'erro', detalhe: erro.message });
          }
        });
        return elemento('li', {}, botao);
      }));
    }
    busca.addEventListener('input', desenhar);
    // Enter usa o primeiro da lista; setas descem para a lista.
    busca.addEventListener('keydown', (evento) => {
      if (evento.key === 'Enter') { evento.preventDefault(); lista.querySelector('button:not(:disabled)')?.click(); }
      if (evento.key === 'ArrowDown') { evento.preventDefault(); lista.querySelector('button')?.focus(); }
    });
    lista.addEventListener('keydown', (evento) => {
      if (!['ArrowDown', 'ArrowUp'].includes(evento.key)) return;
      evento.preventDefault();
      const botoes = [...lista.querySelectorAll('button')];
      const atual = botoes.indexOf(document.activeElement);
      const proximo = atual + (evento.key === 'ArrowDown' ? 1 : -1);
      if (proximo < 0) busca.focus(); else botoes[Math.min(proximo, botoes.length - 1)]?.focus();
    });

    janela.append(
      elemento('header', { classe: 'escolher-modelo-topo' },
        elemento('div', {},
          elemento('h2', { texto: 'Usar um modelo' }),
          contador),
        fecharJanela),
      busca,
      lista,
      elemento('p', { classe: 'escolher-modelo-dica', texto: 'O formulário é preenchido com o modelo; revise antes de criar.' }));
    document.body.append(janela);
    janela.desenhar = desenhar;
    janelaModelos = janela;
    desenhar();
    janela.showModal();
    busca.focus();
  }
  let janelaModelos = null;
  botaoModelo.addEventListener('click', abrirEscolherModelo);

  function preencher(dados, { doModelo = false } = {}) {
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
      sincronizarUrgente();
    }

    // Responsáveis (só quem continua com a tarefa e ainda está ativo).
    const usuarios = destinos.flatMap((destino) => destino.responsaveis
      .filter((p) => !['ENCAMINHADA', 'CANCELADA'].includes(p.status))
      .map((p) => Number(p.usuario_id)));
    const semResponsavel = responsaveis.definir([...new Set(usuarios)]);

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

    campoCopiar.value = doModelo ? '' : String(tarefa.id);
    marcarModeloAplicado(doModelo ? tarefa : null);
    toast(doModelo ? `Modelo #${tarefa.id} aplicado` : `Copiado da tarefa #${tarefa.id}`, {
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

  // Tarefa modelo: processo salvo (sem prazo, sem recorrência, sem avisar ninguém).
  const caixaModelo = elemento('input', { attrs: { type: 'checkbox' } });
  const opcaoModelo = elemento('label', { classe: 'opcao-modelo', attrs: { hidden: true, title: 'Fica na lista de modelos para criar tarefas a partir dela' } },
    caixaModelo,
    elemento('span', {},
      elemento('strong', { texto: 'Salvar como tarefa modelo' }),
      elemento('small', { texto: ' — não entra como pendente; fica na lista de modelos para todos reutilizarem (ex.: passo a passo de formatação).' })));
  caixaModelo.addEventListener('change', () => {
    const modelo = caixaModelo.checked;
    dialog.classList.toggle('criando-modelo', modelo);
    salvar.textContent = modelo ? 'Salvar modelo' : 'Criar tarefa';
    for (const c of [dataInicio, vencimento]) c.disabled = modelo;
    blocoRecorrencia.hidden = modelo;
  });

  const form = elemento('form', { classe: 'form-criar' },
    elemento('header', { classe: 'modal-reuniao-topo' }, elemento('h2', { texto: 'Criar tarefa' }), fechar),
    barraAtalhos,
    elemento('div', { classe: 'criar-grade' },
      elemento('div', { classe: 'criar-coluna' },
        campo('Nome da tarefa *', titulo),
        elemento('section', { classe: 'criar-secao' },
          elemento('h3', { texto: 'Para quem vai' }), responsaveis.elemento),
        elemento('section', { classe: 'criar-secao' },
          elemento('h3', { texto: 'Prioridade e prazo' }),
          prioridade, dicaUrgente, dicaSemUrgente,
          elemento('div', { classe: 'destino-linha' },
            campo('Data inicial', dataInicio), campo('Vencimento', vencimento))),
        blocoRecorrencia),
      elemento('div', { classe: 'criar-coluna' },
        // Lembrete do ditado do Windows (Win + H funciona em qualquer campo de texto).
        elemento('p', { classe: 'dica-ditado' },
          '🎤 Se está usando computador e tem microfone, pode ditar em vez de digitar: ',
          'clique no campo e aperte ',
          elemento('kbd', { texto: 'Windows' }), ' + ', elemento('kbd', { texto: 'H' }), '.'),
        elemento('div', { classe: 'campo' }, elemento('span', { texto: 'Descrição' }),
          barraFormatacao(descricao),
          elemento('div', { classe: 'campo-com-emoji' }, descricao, botaoEmojis(descricao))),
        elemento('section', { classe: 'criar-secao' },
          elemento('h3', { texto: 'Checklist' }), areaChecklist, maisChecklist),
        elemento('section', { classe: 'criar-secao' },
          elemento('h3', { texto: 'Anexos' }), listaArquivos, anexar, seletor))),
    mensagem,
    elemento('footer', { classe: 'modal-acoes' }, opcaoModelo, cancelar, salvar));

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
        responsaveis: responsaveis.escolhidos(),
        checklist: lerChecklist(),
        recorrencia: null,
        modelo: caixaModelo.checked
      };

      if (!corpo.responsaveis.length) {
        responsaveis.focar();
        throw new Error('Escolha pelo menos um colaborador responsável.');
      }

      if (corpo.modelo) {
        corpo.data_inicio = null;
        corpo.vencimento = null;
      } else {
        corpo.recorrencia = recorrenciaCampos.valor();
      }
    } catch (erro) {
      mensagem.textContent = erro.message;
      return;
    }

    // Vencimento no sábado ou domingo: confirma antes (atrapalha a
    // organização de quem recebe). Pode trocar para segunda com um clique.
    if (corpo.vencimento && ehFimDeSemana(corpo.vencimento)) {
      const escolha = await perguntarFimDeSemana(corpo.vencimento);
      if (escolha === 'voltar') {
        vencimento.focus();
        vencimento.showPicker?.();
        return;
      }
      if (escolha === 'segunda') {
        corpo.vencimento = proximaSegunda(corpo.vencimento);
        vencimento.value = corpo.vencimento;
      }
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
      aoCriar?.(id);
      toast(corpo.modelo ? `Modelo #${id} salvo` : `Tarefa #${id} criada`, {
        tipo: falhas ? 'erro' : 'sucesso',
        detalhe: falhas ? `${falhas} anexo(s) não foram enviados. Anexe pelo detalhe da tarefa.` : corpo.titulo,
        aoClicar: async () => (await import('/js/detalhe-tarefa.js')).abrirDetalheTarefa(id)
      });
    } catch (erro) {
      mensagem.textContent = erro.message;
      salvar.disabled = false;
      salvar.textContent = caixaModelo.checked ? 'Salvar modelo' : 'Criar tarefa';
    }
  });

  // Modelos para usar e se esta pessoa pode salvar como modelo.
  requisitar('/api/tarefas/modelos')
    .then(({ itens, pode_gerenciar: podeGerenciar }) => {
      modelos = itens;
      contadorModelos.textContent = String(itens.length);
      contadorModelos.hidden = false;
      if (janelaModelos?.open) janelaModelos.desenhar();
      opcaoModelo.hidden = !podeGerenciar;
      if (modelo && podeGerenciar) {
        caixaModelo.checked = true;
        caixaModelo.dispatchEvent(new Event('change'));
      }
    })
    .catch(() => {
      modelos = [];
      botaoModelo.title = 'Não foi possível carregar os modelos';
    });

  dialog.showModal();
  if (copiarDe) preencher(copiarDe, { doModelo: Boolean(copiarDe.tarefa?.eh_modelo || copiarDe.permissoes?.eh_modelo) });
  avisoAtencao(() => { if (!copiarDe) titulo.focus(); });
}

// ---------- Vencimento no fim de semana ----------
const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

function diaDaSemana(iso) {
  const [ano, mes, dia] = iso.split('-').map(Number);
  return new Date(ano, mes - 1, dia).getDay();
}
function ehFimDeSemana(iso) {
  const dia = diaDaSemana(iso);
  return dia === 0 || dia === 6;
}
function proximaSegunda(iso) {
  const [ano, mes, dia] = iso.split('-').map(Number);
  const data = new Date(ano, mes - 1, dia);
  data.setDate(data.getDate() + (data.getDay() === 6 ? 2 : 1));
  return `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}-${String(data.getDate()).padStart(2, '0')}`;
}
function dataBr(iso) {
  const [ano, mes, dia] = iso.split('-');
  return `${dia}/${mes}/${ano}`;
}

// Devolve 'manter', 'segunda' ou 'voltar'.
function perguntarFimDeSemana(iso) {
  return new Promise((resolver) => {
    const nomeDia = DIAS[diaDaSemana(iso)];
    const segunda = proximaSegunda(iso);
    let escolha = 'voltar';
    const botao = (texto, classe, valor) => {
      const b = elemento('button', { classe, texto, attrs: { type: 'button' } });
      b.addEventListener('click', () => { escolha = valor; janela.close(); });
      return b;
    };
    const usarSegunda = botao(`Mudar para segunda (${dataBr(segunda).slice(0, 5)})`, 'botao-acao', 'segunda');
    const janela = elemento('dialog', { classe: 'modal-pequeno modal-atencao modal-fim-semana', attrs: { role: 'alertdialog' } },
      elemento('form', { attrs: { method: 'dialog' } },
        elemento('h2', { texto: 'Vencimento no fim de semana' }),
        elemento('p', {},
          'O vencimento ', elemento('strong', { texto: dataBr(iso) }),
          ` cai num ${nomeDia}. Quer mesmo criar a tarefa com vencimento nesse dia?`),
        elemento('p', { classe: 'fim-semana-dica', texto: 'Vencimento no fim de semana atrapalha a organização das prioridades de quem recebe a tarefa.' }),
        elemento('div', { classe: 'modal-acoes' },
          botao('Voltar e trocar a data', 'botao-secundario', 'voltar'),
          botao(`Manter ${nomeDia}`, 'botao-secundario', 'manter'),
          usarSegunda)));
    janela.addEventListener('close', () => { janela.remove(); resolver(escolha); });
    document.body.append(janela);
    janela.showModal();
    usarSegunda.focus();
  });
}

// Ícone de documento/modelo do botão "Usar modelo".
function iconeModelo() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icone');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = '<rect x="4" y="3.5" width="12" height="15" rx="2"/><path d="M8 7.5h4M8 11h4"/><path d="M8 21h10a2 2 0 0 0 2-2V7"/>';
  return svg;
}

// Alerta mostrado toda vez que a janela "Criar tarefa" abre.
function avisoAtencao(aoFechar) {
  const aviso = elemento('dialog', { classe: 'modal-pequeno modal-atencao', attrs: { role: 'alertdialog' } });
  const ok = elemento('button', { classe: 'botao-acao', texto: 'Entendi', attrs: { type: 'submit' } });
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'atencao-icone');
  svg.setAttribute('aria-hidden', 'true');
  const uso = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  uso.setAttribute('href', '#i-urgente');
  svg.append(uso);
  const form = elemento('form', { attrs: { method: 'dialog' } },
    svg,
    elemento('h2', { texto: 'Atenção' }),
    elemento('p', { texto: 'Seja objetivo e o mais específico possível. Lembre-se: você está criando uma tarefa.' }),
    elemento('div', { classe: 'modal-acoes' }, ok));
  aviso.append(form);
  document.body.append(aviso);
  aviso.addEventListener('close', () => { aviso.remove(); aoFechar?.(); });
  aviso.showModal();
  ok.focus();
}
