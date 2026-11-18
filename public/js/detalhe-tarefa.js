// Tela 7 — Detalhe da tarefa.
// Abre em qualquer aba: abrirDetalheTarefa(id, { aoFechar }).
//
// Coluna principal: descrição, conversa (respostas + histórico) e caixa de resposta.
// Coluna lateral:   responsáveis (iniciar, finalizar, encaminhar), checklist, anexos.

import { requisitar } from '/js/api.js';
import {
  elemento, toast, formatarDia, formatarDataHora, situacaoPrazo,
  seloStatus, seloUrgente, formatarTamanho
} from '/js/ui.js';
import { atualizarContadores, aoAtualizar } from '/js/eventos.js';
import { ativarMencoes, textoComMencoes } from '/js/mencoes.js';
import { perguntarFinalizacao } from '/js/finalizar.js';

const LIMITE_ANEXO = 25 * 1024 * 1024;

// Como cada evento do histórico aparece na conversa: "<autor> <frase>".
function fraseDoEvento({ acao, detalhes }) {
  const minuscula = (texto) => texto.charAt(0).toLowerCase() + texto.slice(1);

  switch (acao) {
    case 'CRIADA': return 'criou a tarefa';
    case 'ATRIBUICAO_ABERTA': return 'abriu a tarefa';
    case 'ATRIBUICAO_INICIADA': return 'iniciou o atendimento';
    case 'ATRIBUICAO_CONCLUIDA':
      return /para todos/i.test(detalhes ?? '') ? minuscula(detalhes).replace(/\.$/, '') : 'finalizou sua parte';
    case 'ALERTA_GESTOR': return 'avisou o gestor: 2 minutos sem solução';
    case 'PRAZO_URGENTE_EXCEDIDO': return 'marcou o prazo de 5 minutos como excedido';
    case 'PLANEJAMENTO_ALTERADO': {
      const datas = /mudou de (.+) para (.+)\.$/.exec(detalhes ?? '');
      return datas ? `replanejou de ${datas[1]} para ${datas[2]}` : 'replanejou';
    }
    default:
      // Checklist, encaminhamento e anexo já trazem a frase pronta no detalhe.
      return detalhes ? minuscula(detalhes) : acao.toLowerCase();
  }
}

function textoDescricao(html) {
  // O backend guarda a descrição escapada, com <br> nas quebras.
  // Um <textarea> converte as entidades de volta em texto sem criar elementos.
  const conversor = document.createElement('textarea');
  conversor.innerHTML = String(html || '').replace(/<br\s*\/?>/gi, '\n');
  return conversor.value.trim();
}

// Troca as marcas [imagem: nome] (prints colados na criação) pela imagem anexada.
function descricaoComImagens(texto, arquivos) {
  const imagens = new Map();
  for (const a of arquivos) if (String(a.mime).startsWith('image/')) imagens.set(a.nome_original, a);
  const partes = [];
  let ultimo = 0;
  for (const achado of texto.matchAll(/\[imagem: ([^\]\n]{1,200})\]/g)) {
    const anexo = imagens.get(achado[1].trim());
    if (!anexo) continue;
    if (achado.index > ultimo) partes.push(texto.slice(ultimo, achado.index));
    partes.push(elemento('a', {
      classe: 'descricao-imagem',
      attrs: { href: `/api/anexos/${anexo.id}`, target: '_blank', rel: 'noopener', title: 'Abrir em tamanho real' }
    }, elemento('img', { attrs: { src: `/api/anexos/${anexo.id}`, alt: anexo.nome_original, loading: 'lazy' } })));
    ultimo = achado.index + achado[0].length;
    if (texto[ultimo] === '\n') ultimo++;
  }
  if (ultimo < texto.length) partes.push(texto.slice(ultimo));
  return partes;
}

function campoMeta(rotulo, valor, classe = '') {
  return elemento('div', { classe: `detalhe-meta-item ${classe}`.trim() },
    elemento('span', { texto: rotulo }),
    elemento('strong', { texto: valor ?? '—' }));
}

function painel(titulo, ...filhos) {
  return elemento('section', { classe: 'detalhe-painel' },
    elemento('h3', { texto: titulo }), ...filhos);
}

// ---------------------------------------------------------------------------
// Encaminhar: pequeno diálogo para escolher o novo responsável.
// As regras são as mesmas da criação; o servidor confere tudo de novo.
// ---------------------------------------------------------------------------
let catalogoCache = null;

async function catalogo() {
  catalogoCache ??= await requisitar('/api/tarefas/catalogo');
  return catalogoCache;
}

async function abrirEncaminhar({ tarefaId, destino, pessoa, aoConcluir }) {
  const { assuntos, usuarios } = await catalogo();
  const assunto = assuntos.find((a) => a.id === destino.assunto_id);
  const exigeVinculo = assunto && !assunto.permite_responsavel_livre;

  // usuarios vem uma linha por (usuário, assunto vinculado).
  const elegiveis = new Map();
  for (const u of usuarios) {
    if (u.id === pessoa.usuario_id) continue;
    if (!u.coringa) {
      if (u.setor_id !== destino.setor_id) continue;
      if (assunto?.somente_gestor && !u.gestor) continue;
      if (exigeVinculo && u.assunto_id !== assunto.id) continue;
    }
    elegiveis.set(u.id, u.nome);
  }

  const dialog = elemento('dialog', { classe: 'modal-pequeno' });
  const select = elemento('select', { attrs: { required: true } },
    elemento('option', { texto: 'Selecione…', attrs: { value: '' } }),
    ...[...elegiveis].map(([id, nome]) => elemento('option', { texto: nome, attrs: { value: id } })));
  const motivo = elemento('textarea', {
    attrs: { maxlength: '500', rows: '3', placeholder: 'Opcional: por que está encaminhando?' }
  });
  const erro = elemento('p', { classe: 'detalhe-erro', attrs: { role: 'alert' } });
  const cancelar = elemento('button', { classe: 'botao-secundario', texto: 'Cancelar', attrs: { type: 'button' } });
  const confirmar = elemento('button', { classe: 'botao-acao', texto: 'Encaminhar', attrs: { type: 'submit' } });

  const form = elemento('form', {},
    elemento('h2', { texto: 'Encaminhar atribuição' }),
    elemento('p', {
      classe: 'modal-dica',
      texto: `De ${pessoa.nome} · ${destino.setor} · ${destino.assunto ?? ''}`
    }),
    elemento('label', {}, elemento('span', { texto: 'Novo responsável' }), select),
    elemento('label', {}, elemento('span', { texto: 'Motivo' }), motivo),
    erro,
    elemento('div', { classe: 'modal-acoes' }, cancelar, confirmar));

  if (!elegiveis.size) {
    select.disabled = true;
    confirmar.disabled = true;
    erro.textContent = 'Não há outra pessoa habilitada para este setor e assunto.';
  }

  dialog.append(form);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove());
  cancelar.addEventListener('click', () => dialog.close());

  form.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    confirmar.disabled = true;
    erro.textContent = '';
    try {
      await requisitar(`/api/tarefas/${tarefaId}/encaminhar`, {
        method: 'POST',
        body: JSON.stringify({
          atribuicao_id: pessoa.atribuicao_id,
          usuario_id: Number(select.value),
          motivo: motivo.value.trim()
        })
      });
      dialog.close();
      toast('Tarefa encaminhada', { tipo: 'sucesso', detalhe: `Para ${elegiveis.get(Number(select.value))}` });
      aoConcluir();
    } catch (falha) {
      erro.textContent = falha.message;
      confirmar.disabled = false;
    }
  });

  dialog.showModal();
  select.focus();
}

// ---------------------------------------------------------------------------
// Atribuir pessoas: inclui gente de qualquer setor/assunto sem tirar ninguém.
// Usa o mesmo seletor de destino da criação (setor → assunto → chips).
// ---------------------------------------------------------------------------
async function abrirAtribuir({ tarefa, ocupados, aoConcluir }) {
  const { criarDestino, catalogo: catalogoCriacao } = await import('/js/criar-tarefa.js');
  const dados = await catalogoCriacao();

  const dialog = elemento('dialog', { classe: 'modal-pequeno modal-atribuir' });
  const destino = criarDestino(dados, 1, () => {}, ocupados);
  destino.querySelector('legend')?.remove();
  const erro = elemento('p', { classe: 'detalhe-erro', attrs: { role: 'alert' } });
  const cancelar = elemento('button', { classe: 'botao-secundario', texto: 'Cancelar', attrs: { type: 'button' } });
  const confirmar = elemento('button', { classe: 'botao-acao', texto: 'Atribuir', attrs: { type: 'submit' } });

  const form = elemento('form', {},
    elemento('h2', { texto: 'Atribuir pessoas' }),
    elemento('p', {
      classe: 'modal-dica',
      texto: `#${tarefa.id} — ${tarefa.titulo}. Quem já está na tarefa continua; as pessoas escolhidas entram junto.`
    }),
    destino, erro,
    elemento('div', { classe: 'modal-acoes' }, cancelar, confirmar));

  dialog.append(form);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove());
  cancelar.addEventListener('click', () => dialog.close());

  form.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    erro.textContent = '';
    let corpo;
    try {
      corpo = destino.lerDestino();
    } catch (falha) {
      erro.textContent = falha.message.replace(/^Destino 1: /, '');
      return;
    }
    confirmar.disabled = true;
    try {
      const { nomes } = await requisitar(`/api/tarefas/${tarefa.id}/atribuir`, {
        method: 'POST', body: JSON.stringify(corpo)
      });
      dialog.close();
      toast('Pessoas atribuídas', { tipo: 'sucesso', detalhe: nomes });
      aoConcluir();
    } catch (falha) {
      erro.textContent = falha.message;
      confirmar.disabled = false;
    }
  });

  dialog.showModal();
  destino.querySelector('select')?.focus();
}

// ---------------------------------------------------------------------------
// Editar o título (só quem criou): troca o h2 por um campo no lugar.
// ---------------------------------------------------------------------------
function editarTitulo({ tarefa, titulo, aoSalvar }) {
  const entrada = elemento('input', {
    classe: 'titulo-edicao',
    attrs: { value: tarefa.titulo, maxlength: '180', 'aria-label': 'Título da tarefa' }
  });
  const salvar = elemento('button', { classe: 'botao-acao', texto: 'Salvar', attrs: { type: 'submit' } });
  const cancelar = elemento('button', { classe: 'botao-secundario', texto: 'Cancelar', attrs: { type: 'button' } });
  const form = elemento('form', { classe: 'form-titulo' },
    elemento('span', { classe: 'titulo-numero', texto: `#${tarefa.id}` }), entrada, salvar, cancelar);

  const desfazer = () => { form.replaceWith(titulo); };
  cancelar.addEventListener('click', desfazer);
  entrada.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); desfazer(); } });

  form.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    const novo = entrada.value.replace(/\s+/g, ' ').trim();
    if (!novo) return entrada.focus();
    if (novo === tarefa.titulo) return desfazer();
    salvar.disabled = true;
    try {
      await requisitar(`/api/tarefas/${tarefa.id}/titulo`, {
        method: 'PATCH', body: JSON.stringify({ titulo: novo })
      });
      form.replaceWith(titulo);
      toast('Título alterado', { tipo: 'sucesso', detalhe: novo });
      aoSalvar();
    } catch (falha) {
      toast('Título não alterado', { tipo: 'erro', detalhe: falha.message });
      salvar.disabled = false;
    }
  });

  titulo.replaceWith(form);
  entrada.focus();
  entrada.select();
}

// ---------------------------------------------------------------------------
// Faixa "Tarefa recorrente" no topo do detalhe
// ---------------------------------------------------------------------------
function faixaRecorrencia(r, tarefaId, aoMudar) {
  const unidade = {
    DIARIA: ['dia', 'dias'], SEMANAL: ['semana', 'semanas'],
    MENSAL: ['mês', 'meses'], ANUAL: ['ano', 'anos']
  }[r.frequencia];
  const regra = r.intervalo === 1
    ? { DIARIA: 'Todo dia', SEMANAL: 'Toda semana', MENSAL: 'Todo mês', ANUAL: 'Todo ano' }[r.frequencia]
    : `A cada ${r.intervalo} ${unidade[1]}`;

  const partes = [regra];
  if (r.modo === 'AO_CONCLUIR') partes.push('a próxima sai quando esta for concluída');
  else if (r.ativa) partes.push(`próxima em ${formatarDia(r.proxima_ocorrencia)}`);
  if (r.max_ocorrencias) partes.push(`${r.ocorrencias_criadas} de ${r.max_ocorrencias}`);
  if (r.termina_em) partes.push(`até ${formatarDia(r.termina_em)}`);

  const faixa = elemento('div', { classe: 'detalhe-recorrencia' },
    elemento('strong', { texto: r.ativa ? 'Tarefa recorrente' : 'Recorrência encerrada' }),
    elemento('span', { texto: partes.join(' · ') }));

  if (r.pode_parar) {
    const parar = elemento('button', { classe: 'link-acao', texto: 'Parar recorrência', attrs: { type: 'button' } });
    parar.addEventListener('click', async () => {
      if (!confirm('Parar esta recorrência? As tarefas já criadas continuam; só não serão criadas novas.')) return;
      parar.disabled = true;
      try {
        await requisitar(`/api/tarefas/${tarefaId}/recorrencia`, {
          method: 'PATCH', body: JSON.stringify({ ativa: false })
        });
        toast('Recorrência encerrada', { tipo: 'sucesso' });
        await aoMudar();
      } catch (erro) {
        parar.disabled = false;
        toast('Não foi possível parar', { tipo: 'erro', detalhe: erro.message });
      }
    });
    faixa.append(parar);
  }

  return faixa;
}

// ---------------------------------------------------------------------------
// Detalhe
// ---------------------------------------------------------------------------
export async function abrirDetalheTarefa(id, { aoFechar } = {}) {
  if (document.querySelector('#modal-detalhe-tarefa')) return;

  const dialog = elemento('dialog', {
    classe: 'modal-detalhe-tarefa',
    attrs: { id: 'modal-detalhe-tarefa', 'aria-labelledby': 'detalhe-tarefa-titulo' }
  });

  const titulo = elemento('h2', { texto: `Tarefa #${id}`, attrs: { id: 'detalhe-tarefa-titulo' } });
  const selosTopo = elemento('div', { classe: 'detalhe-selos' });
  const acoesTopo = elemento('div', { classe: 'detalhe-acoes-topo' });
  const fechar = elemento('button', {
    classe: 'detalhe-fechar', texto: '×',
    attrs: { type: 'button', 'aria-label': 'Fechar detalhes da tarefa' }
  });

  const lapis = elemento('button', {
    classe: 'botao-lapis', texto: '✎',
    attrs: { type: 'button', hidden: true, title: 'Editar título', 'aria-label': 'Editar título' }
  });
  const linhaTitulo = elemento('div', { classe: 'detalhe-linha-titulo' }, titulo, lapis);

  const topo = elemento('header', { classe: 'detalhe-topo' },
    elemento('div', { classe: 'detalhe-cabecalho' },
      selosTopo, linhaTitulo),
    acoesTopo, fechar);

  const corpo = elemento('div', {
    classe: 'detalhe-corpo',
    attrs: { 'aria-live': 'polite' }
  }, elemento('p', { classe: 'vazio', texto: 'Carregando tarefa...' }));

  dialog.append(topo, corpo);
  document.body.append(dialog);

  let houveMudanca = false;
  let pararDeOuvir = null;

  fechar.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (evento) => {
    if (evento.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => {
    pararDeOuvir?.();
    dialog.remove();
    if (houveMudanca) atualizarContadores();
    aoFechar?.();
  });

  dialog.showModal();

  // Quem pode ser mencionado com @ (carregado uma vez por abertura).
  let mencionaveis = { pessoas: [], eu: null };

  async function carregar({ primeiraVez = false } = {}) {
    try {
      const [dados, pessoas] = await Promise.all([
        requisitar(`/api/tarefas/${encodeURIComponent(id)}`),
        primeiraVez
          ? requisitar(`/api/tarefas/${encodeURIComponent(id)}/mencionaveis`).catch(() => null)
          : null
      ]);
      if (pessoas) mencionaveis = pessoas;
      if (!dialog.isConnected) return;
      desenhar(dados);

      // Marca como lida e, em tarefa minha, registra a abertura
      // (é o início do relógio de 5 minutos nas urgentes).
      if (primeiraVez) {
        requisitar(`/api/tarefas/${encodeURIComponent(id)}/abrir`, { method: 'POST' })
          .then((r) => { if (r.abertas?.length) houveMudanca = true; })
          .catch((erro) => console.error(erro));
      }
    } catch (erro) {
      if (dialog.isConnected) {
        corpo.replaceChildren(elemento('p', {
          classe: 'vazio', texto: erro.message || 'Não foi possível carregar a tarefa.'
        }));
      }
    }
  }

  // Recarrega mantendo o que a pessoa está digitando na resposta.
  async function recarregar() {
    houveMudanca = true;
    const rascunho = dialog.querySelector('.detalhe-resposta textarea')?.value ?? '';
    const rolagem = dialog.querySelector('.detalhe-conversa')?.scrollTop;
    await carregar();
    const campo = dialog.querySelector('.detalhe-resposta textarea');
    if (campo) campo.value = rascunho;
    const conversa = dialog.querySelector('.detalhe-conversa');
    if (conversa && rolagem != null) conversa.scrollTop = rolagem;
  }

  // Outra pessoa respondeu ou mexeu nesta tarefa enquanto está aberta.
  pararDeOuvir = aoAtualizar((evento, dados) => {
    if (Number(dados?.tarefa_id) === Number(id)) recarregar();
  });

  let ultimoDado = null;

  function desenhar(dados) {
    ultimoDado = dados;
    const { tarefa, destinos, checklist, historico, mensagens, arquivos, permissoes, recorrencia } = dados;
    const podeParticipar = permissoes?.pode_participar;

    // ---------- Topo ----------
    titulo.textContent = `#${tarefa.id} — ${tarefa.titulo}`;
    lapis.hidden = !permissoes?.pode_editar_titulo;
    lapis.onclick = () => {
      if (!titulo.isConnected) return;
      lapis.hidden = true;
      editarTitulo({ tarefa, titulo, aoSalvar: recarregar });
      // Ao cancelar, o título volta e o lápis reaparece.
      new MutationObserver((_, obs) => {
        if (titulo.isConnected) { lapis.hidden = !permissoes?.pode_editar_titulo; obs.disconnect(); }
      }).observe(linhaTitulo, { childList: true });
    };
    selosTopo.replaceChildren(
      ...(tarefa.prioridade === 'URGENTE' ? [seloUrgente()] : []),
      seloStatus(tarefa.status));

    // Ação principal: iniciar ou finalizar a MINHA atribuição em aberto.
    acoesTopo.replaceChildren();
    const minhas = destinos.flatMap((d) => d.responsaveis)
      .filter((p) => p.minha_atribuicao && ['PENDENTE', 'EM_ANDAMENTO'].includes(p.status));

    if (minhas.length) {
      const minha = minhas[0];
      const iniciar = minha.status === 'PENDENTE';
      const botao = elemento('button', {
        classe: iniciar ? 'botao-acao' : 'botao-acao botao-finalizar',
        texto: iniciar ? 'Iniciar atendimento' : 'Finalizar',
        attrs: { type: 'button' }
      });
      botao.addEventListener('click', async () => {
        // Com outros responsáveis em aberto: só a minha parte ou para todos.
        let escopo = 'MINHA';
        if (!iniciar) {
          const outros = destinos.flatMap((d) => d.responsaveis)
            .filter((p) => p.atribuicao_id !== minha.atribuicao_id && ['PENDENTE', 'EM_ANDAMENTO'].includes(p.status));
          escopo = await perguntarFinalizacao({
            tarefa: `#${tarefa.id} — ${tarefa.titulo}`,
            outros: outros.length,
            nomes: [...new Set(outros.map((p) => p.nome))]
          });
          if (!escopo) return;
        }
        botao.disabled = true;
        try {
          await requisitar(
            `/api/tarefas/${tarefa.id}/atribuicoes/${minha.atribuicao_id}/status`,
            { method: 'PATCH', body: JSON.stringify(iniciar ? { status: 'EM_ANDAMENTO' } : { status: 'CONCLUIDA', escopo }) });
          if (!iniciar) {
            toast(escopo === 'TODOS' ? 'Tarefa finalizada para todos' : 'Sua parte foi finalizada',
              { tipo: 'sucesso', detalhe: `#${tarefa.id}` });
          }
          await recarregar();
        } catch (erro) {
          toast('Não foi possível atualizar', { tipo: 'erro', detalhe: erro.message });
          botao.disabled = false;
        }
      });
      acoesTopo.append(botao);
    }

    // Copiar: abre "Criar tarefa" já preenchido com esta tarefa.
    const copiar = elemento('button', {
      classe: 'botao-secundario botao-copiar',
      texto: 'Copiar tarefa',
      attrs: { type: 'button', title: 'Criar uma nova tarefa a partir desta' }
    });
    copiar.addEventListener('click', async () => {
      const dadosAtuais = ultimoDado;
      dialog.close();
      const { abrirCriarTarefa } = await import('/js/criar-tarefa.js');
      abrirCriarTarefa({ copiarDe: dadosAtuais });
    });
    acoesTopo.prepend(copiar);

    // ---------- Dados ----------
    const prazo = situacaoPrazo(tarefa.vencimento);
    const aberta = !['CONCLUIDA', 'CANCELADA'].includes(tarefa.status);

    const meta = elemento('div', { classe: 'detalhe-meta' },
      campoMeta('Autor', tarefa.autor),
      campoMeta('Filial', tarefa.empresa_origem),
      campoMeta('Criada em', formatarDataHora(tarefa.criado_em)),
      campoMeta('Data inicial', tarefa.data_inicio ? formatarDia(tarefa.data_inicio) : '—'),
      campoMeta('Vencimento', formatarDia(tarefa.vencimento),
        aberta && prazo === 'atrasada' ? 'atrasada' : ''));

    // ---------- Descrição ----------
    const textoDesc = textoDescricao(tarefa.descricao_html);
    const descricao = painel('Descrição',
      textoDesc
        ? elemento('div', { classe: 'detalhe-texto' }, ...descricaoComImagens(textoDesc, arquivos))
        : elemento('p', { classe: 'detalhe-texto vazio-inline', texto: 'Sem descrição.' }));

    // ---------- Conversa: respostas + histórico, em ordem de tempo ----------
    const linhaTempo = [
      ...historico.map((h) => ({ tipo: 'evento', quando: h.criado_em, ...h })),
      ...mensagens.map((m) => ({ tipo: 'mensagem', quando: m.criado_em, ...m }))
    ].sort((a, b) => new Date(a.quando) - new Date(b.quando));

    const conversa = elemento('ol', { classe: 'detalhe-conversa' },
      ...linhaTempo.map((item) => {
        if (item.tipo === 'mensagem') {
          return elemento('li', { classe: 'conversa-mensagem' },
            elemento('div', { classe: 'conversa-autor' },
              elemento('strong', { texto: item.autor }),
              elemento('time', { texto: formatarDataHora(item.criado_em) })),
            elemento('p', {}, ...textoComMencoes(
              item.texto,
              [...mencionaveis.pessoas.map((p) => p.nome), mencionaveis.eu?.nome],
              mencionaveis.eu?.nome)));
        }
        return elemento('li', { classe: `conversa-evento evento-${item.acao.toLowerCase()}` },
          elemento('span', { classe: 'evento-ponto', attrs: { 'aria-hidden': 'true' } }),
          elemento('p', {},
            elemento('strong', { texto: item.autor ?? 'Sistema' }),
            ` ${fraseDoEvento(item)}`,
            elemento('time', { texto: formatarDataHora(item.criado_em) })));
      }));

    const caixaResposta = elemento('textarea', {
      attrs: {
        rows: '3', maxlength: '5000', 'aria-label': 'Resposta',
        placeholder: 'Escreva uma resposta… Use @ para mencionar alguém'
      }
    });
    const enviar = elemento('button', { classe: 'botao-acao', texto: 'Responder', attrs: { type: 'submit' } });
    const campoResposta = elemento('div', { classe: 'resposta-campo' }, caixaResposta);
    const formResposta = elemento('form', { classe: 'detalhe-resposta' }, campoResposta, enviar);
    const mencoes = ativarMencoes(caixaResposta, mencionaveis.pessoas);

    formResposta.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      const texto = caixaResposta.value.trim();
      if (!texto) return caixaResposta.focus();
      enviar.disabled = true;
      try {
        const { mencionados } = await requisitar(`/api/tarefas/${tarefa.id}/mensagens`, {
          method: 'POST', body: JSON.stringify({ texto, mencoes: mencoes.mencionados() })
        });
        caixaResposta.value = '';
        mencoes.limpar();
        if (mencionados?.length) {
          const nomes = mencionaveis.pessoas
            .filter((p) => mencionados.includes(p.id)).map((p) => p.nome);
          toast('Menção enviada', { tipo: 'sucesso', detalhe: `Avisado: ${nomes.join(', ')}`, duracao: 3500 });
        }
        await recarregar();
        const lista = dialog.querySelector('.detalhe-conversa');
        if (lista) lista.scrollTop = lista.scrollHeight;
      } catch (erro) {
        toast('Resposta não enviada', { tipo: 'erro', detalhe: erro.message });
        enviar.disabled = false;
      }
    });

    // Ctrl+Enter envia.
    caixaResposta.addEventListener('keydown', (evento) => {
      if (evento.key === 'Enter' && (evento.ctrlKey || evento.metaKey)) formResposta.requestSubmit();
    });

    const secaoConversa = painel('Conversa e histórico', conversa,
      podeParticipar ? formResposta : null);
    secaoConversa.classList.add('detalhe-painel-conversa');

    // ---------- Responsáveis ----------
    const secaoResponsaveis = painel('Responsáveis',
      ...destinos.map((destino) => elemento('div', { classe: 'detalhe-destino' },
        elemento('p', { classe: 'destino-titulo', texto: `${destino.setor} · ${destino.assunto ?? 'Sem assunto'}` }),
        elemento('ul', {},
          ...destino.responsaveis.map((pessoa) => {
            const linha = elemento('li', {
              classe: ['ENCAMINHADA', 'CANCELADA'].includes(pessoa.status) ? 'inativo' : ''
            },
            elemento('span', { classe: 'pessoa-nome', texto: pessoa.minha_atribuicao ? `${pessoa.nome} (você)` : pessoa.nome }),
            seloStatus(pessoa.status));

            if (pessoa.pode_encaminhar) {
              const botao = elemento('button', {
                classe: 'link-acao', texto: 'Encaminhar',
                attrs: { type: 'button', title: `Encaminhar a atribuição de ${pessoa.nome}` }
              });
              botao.addEventListener('click', () => abrirEncaminhar({
                tarefaId: tarefa.id, destino, pessoa, aoConcluir: recarregar
              }).catch((erro) => toast('Erro', { tipo: 'erro', detalhe: erro.message })));
              linha.append(botao);
            }
            return linha;
          })))),
      permissoes?.pode_atribuir ? (() => {
        const botao = elemento('button', {
          classe: 'link-acao', texto: '+ Atribuir pessoas',
          attrs: { type: 'button', title: 'Incluir pessoas de qualquer setor nesta tarefa' }
        });
        // Quem já está com a tarefa em aberto não aparece para escolher.
        const ocupados = new Set(destinos.flatMap((d) => d.responsaveis)
          .filter((r) => ['PENDENTE', 'EM_ANDAMENTO'].includes(r.status))
          .map((r) => Number(r.usuario_id)));
        botao.addEventListener('click', () => abrirAtribuir({ tarefa, ocupados, aoConcluir: recarregar })
          .catch((erro) => toast('Erro', { tipo: 'erro', detalhe: erro.message })));
        return botao;
      })() : null);

    // ---------- Checklist (várias, com nome) ----------
    // Itens sem grupo formam a checklist padrão; cada grupo é uma checklist
    // com nome (ex.: "Checklist Erick"), com seu próprio progresso.
    const feitos = checklist.filter((item) => item.concluido).length;

    async function adicionarItem(texto, grupo, campoFoco) {
      await requisitar(`/api/tarefas/${tarefa.id}/checklist`, {
        method: 'POST', body: JSON.stringify({ texto, grupo: grupo || null })
      });
      await recarregar();
      if (campoFoco) {
        dialog.querySelector(`.checklist-grupo[data-grupo="${CSS.escape(grupo ?? '')}"] .checklist-novo input`)?.focus();
      }
    }

    function barraProgresso(itens) {
      const ok = itens.filter((item) => item.concluido).length;
      return elemento('div', {
        classe: 'checklist-progresso',
        attrs: { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(itens.length), 'aria-valuenow': String(ok) }
      }, elemento('span', { attrs: { style: `width:${itens.length ? (ok / itens.length) * 100 : 0}%` } }));
    }

    function itemChecklist(item) {
      const caixa = elemento('input', {
        attrs: { type: 'checkbox', 'aria-label': item.texto, disabled: podeParticipar ? null : true }
      });
      caixa.checked = item.concluido;
      caixa.addEventListener('change', async () => {
        caixa.disabled = true;
        try {
          await requisitar(`/api/tarefas/${tarefa.id}/checklist/${item.id}`, {
            method: 'PATCH', body: JSON.stringify({ concluido: caixa.checked })
          });
          await recarregar();
        } catch (erro) {
          caixa.checked = !caixa.checked;
          caixa.disabled = false;
          toast('Checklist não atualizado', { tipo: 'erro', detalhe: erro.message });
        }
      });
      const linha = elemento('li', { classe: item.concluido ? 'concluido' : '' },
        elemento('label', {}, caixa, elemento('span', { texto: item.texto })));

      // Lixeira: só para quem criou o item.
      if (item.pode_excluir) {
        linha.append(botaoLixeira(`Excluir o item "${item.texto}"`, async () => {
          if (!confirm(`Excluir o item "${item.texto}"?`)) return;
          await requisitar(`/api/tarefas/${tarefa.id}/checklist/${item.id}`, { method: 'DELETE' });
          toast('Item excluído', { tipo: 'sucesso', detalhe: item.texto, duracao: 3000 });
          await recarregar();
        }));
      }
      return linha;
    }

    function botaoLixeira(rotulo, acao) {
      const botao = elemento('button', {
        classe: 'botao-lixeira',
        attrs: { type: 'button', title: rotulo, 'aria-label': rotulo }
      });
      botao.innerHTML = '<svg class="icone" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-lixeira"/></svg>';
      botao.addEventListener('click', async (evento) => {
        evento.preventDefault();
        evento.stopPropagation();
        botao.disabled = true;
        try {
          await acao();
        } catch (erro) {
          toast('Não foi possível excluir', { tipo: 'erro', detalhe: erro.message });
        } finally {
          botao.disabled = false;
        }
      });
      return botao;
    }

    function formNovoItem(grupo) {
      const campo = elemento('input', {
        attrs: { maxlength: '255', placeholder: 'Adicionar item…', 'aria-label': `Novo item em ${grupo || 'Checklist'}` }
      });
      const form = elemento('form', { classe: 'checklist-novo' }, campo,
        elemento('button', { classe: 'link-acao', texto: 'Adicionar', attrs: { type: 'submit' } }));
      form.addEventListener('submit', async (evento) => {
        evento.preventDefault();
        const texto = campo.value.trim();
        if (!texto) return;
        campo.disabled = true;
        try {
          await adicionarItem(texto, grupo, true);
        } catch (erro) {
          campo.disabled = false;
          toast('Item não adicionado', { tipo: 'erro', detalhe: erro.message });
        }
      });
      return form;
    }

    // Agrupa mantendo a ordem em que cada checklist apareceu.
    const grupos = new Map();
    for (const item of checklist) {
      const nome = item.grupo ?? '';
      if (!grupos.has(nome)) grupos.set(nome, []);
      grupos.get(nome).push(item);
    }

    const blocosChecklist = [...grupos].map(([nome, itens]) => {
      const ok = itens.filter((item) => item.concluido).length;
      // Checklist com nome inteira na lixeira: só se todos os itens forem meus.
      const excluirGrupo = nome && itens.every((item) => item.pode_excluir)
        ? botaoLixeira(`Excluir a checklist "${nome}"`, async () => {
            if (!confirm(`Excluir a checklist "${nome}" com ${itens.length} ${itens.length === 1 ? 'item' : 'itens'}?`)) return;
            await requisitar(`/api/tarefas/${tarefa.id}/checklist?grupo=${encodeURIComponent(nome)}`, { method: 'DELETE' });
            toast('Checklist excluída', { tipo: 'sucesso', detalhe: nome, duracao: 3000 });
            await recarregar();
          })
        : null;
      return elemento('div', { classe: 'checklist-grupo', attrs: { 'data-grupo': nome } },
        grupos.size > 1 || nome
          ? elemento('h4', {},
              elemento('span', { texto: nome || 'Checklist' }),
              elemento('small', { texto: `${ok}/${itens.length}` }),
              excluirGrupo)
          : null,
        barraProgresso(itens),
        elemento('ul', { classe: 'detalhe-checklist' }, ...itens.map(itemChecklist)),
        podeParticipar ? formNovoItem(nome) : null);
    });

    // "+ Nova checklist": nome + primeiro item.
    let novaChecklist = null;
    if (podeParticipar) {
      const nome = elemento('input', {
        attrs: { maxlength: '80', required: true, placeholder: 'Nome (ex.: Checklist Erick)', 'aria-label': 'Nome da nova checklist' }
      });
      const primeiro = elemento('input', {
        attrs: { maxlength: '255', required: true, placeholder: 'Primeiro item', 'aria-label': 'Primeiro item da nova checklist' }
      });
      const criar = elemento('button', { classe: 'botao-acao', texto: 'Criar', attrs: { type: 'submit' } });
      const cancelarNova = elemento('button', { classe: 'link-acao', texto: 'Cancelar', attrs: { type: 'button' } });
      const formNova = elemento('form', { classe: 'checklist-nova-form' }, nome, primeiro,
        elemento('div', {}, cancelarNova, criar));
      formNova.hidden = true;

      const abrirNova = elemento('button', { classe: 'link-acao', texto: '+ Nova checklist', attrs: { type: 'button' } });
      abrirNova.addEventListener('click', () => {
        formNova.hidden = false;
        abrirNova.hidden = true;
        nome.focus();
      });
      cancelarNova.addEventListener('click', () => {
        formNova.hidden = true;
        abrirNova.hidden = false;
      });
      formNova.addEventListener('submit', async (evento) => {
        evento.preventDefault();
        const grupo = nome.value.trim();
        if (grupos.has(grupo)) {
          toast('Já existe uma checklist com esse nome', { tipo: 'erro', detalhe: 'Adicione o item nela.' });
          return;
        }
        criar.disabled = true;
        try {
          await adicionarItem(primeiro.value.trim(), grupo, true);
        } catch (erro) {
          criar.disabled = false;
          toast('Checklist não criada', { tipo: 'erro', detalhe: erro.message });
        }
      });
      novaChecklist = elemento('div', { classe: 'checklist-nova' }, abrirNova, formNova);
    }

    const secaoChecklist = painel(
      checklist.length ? `Checklist · ${feitos}/${checklist.length}` : 'Checklist',
      ...(checklist.length
        ? blocosChecklist
        : [elemento('p', { classe: 'vazio-inline', texto: 'Nenhum item.' }),
            podeParticipar ? formNovoItem('') : null]),
      novaChecklist);

    // ---------- Anexos ----------
    const listaAnexos = elemento('ul', { classe: 'detalhe-anexos' },
      ...arquivos.map((arquivo) => elemento('li', {},
        elemento('a', {
          texto: arquivo.nome_original,
          attrs: { href: `/api/anexos/${arquivo.id}`, target: '_blank', rel: 'noopener' }
        }),
        elemento('small', {
          texto: `${formatarTamanho(arquivo.tamanho_bytes)} · ${arquivo.enviado_por} · ${formatarDataHora(arquivo.criado_em)}`
        }))));

    const seletor = elemento('input', { attrs: { type: 'file', multiple: true, hidden: true } });
    const anexar = elemento('button', { classe: 'link-acao', texto: '+ Anexar arquivo', attrs: { type: 'button' } });
    const estadoEnvio = elemento('p', { classe: 'anexo-estado', attrs: { 'aria-live': 'polite' } });

    anexar.addEventListener('click', () => seletor.click());
    seletor.addEventListener('change', async () => {
      const escolhidos = [...seletor.files];
      seletor.value = '';
      anexar.disabled = true;
      let enviados = 0;

      for (const arquivo of escolhidos) {
        if (arquivo.size > LIMITE_ANEXO) {
          toast('Arquivo grande demais', { tipo: 'erro', detalhe: `${arquivo.name} passa de 25 MB.` });
          continue;
        }
        estadoEnvio.textContent = `Enviando ${arquivo.name}…`;
        try {
          await requisitar(`/api/tarefas/${tarefa.id}/anexos`, {
            method: 'POST',
            body: arquivo,
            headers: {
              'Content-Type': 'application/octet-stream',
              'X-Nome-Arquivo': encodeURIComponent(arquivo.name),
              'X-Tipo-Arquivo': arquivo.type || 'application/octet-stream'
            }
          });
          enviados++;
        } catch (erro) {
          toast('Anexo não enviado', { tipo: 'erro', detalhe: `${arquivo.name}: ${erro.message}` });
        }
      }

      estadoEnvio.textContent = '';
      anexar.disabled = false;
      if (enviados) await recarregar();
    });

    const secaoAnexos = painel('Anexos',
      arquivos.length ? listaAnexos : elemento('p', { classe: 'vazio-inline', texto: 'Nenhum anexo.' }),
      podeParticipar ? elemento('div', {}, anexar, seletor, estadoEnvio) : null);

    corpo.replaceChildren(...[
      meta,
      recorrencia ? faixaRecorrencia(recorrencia, tarefa.id, recarregar) : null,
      elemento('div', { classe: 'detalhe-colunas' },
        elemento('div', { classe: 'detalhe-principal' }, descricao, secaoConversa),
        elemento('aside', { classe: 'detalhe-lateral' }, secaoResponsaveis, secaoChecklist, secaoAnexos))
    ].filter(Boolean));

    const lista = dialog.querySelector('.detalhe-conversa');
    if (lista) lista.scrollTop = lista.scrollHeight;
  }

  await carregar({ primeiraVez: true });
}

