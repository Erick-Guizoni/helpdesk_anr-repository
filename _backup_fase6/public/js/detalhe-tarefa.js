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

const LIMITE_ANEXO = 25 * 1024 * 1024;

// Como cada evento do histórico aparece na conversa: "<autor> <frase>".
function fraseDoEvento({ acao, detalhes }) {
  const minuscula = (texto) => texto.charAt(0).toLowerCase() + texto.slice(1);

  switch (acao) {
    case 'CRIADA': return 'criou a tarefa';
    case 'ATRIBUICAO_ABERTA': return 'abriu a tarefa';
    case 'ATRIBUICAO_INICIADA': return 'iniciou o atendimento';
    case 'ATRIBUICAO_CONCLUIDA': return 'finalizou sua parte';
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
    if (u.setor_id !== destino.setor_id || u.id === pessoa.usuario_id) continue;
    if (assunto?.somente_gestor && u.perfil_id !== 2) continue;
    if (exigeVinculo && u.assunto_id !== assunto.id) continue;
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

  const topo = elemento('header', { classe: 'detalhe-topo' },
    elemento('div', { classe: 'detalhe-cabecalho' },
      selosTopo, titulo),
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

  async function carregar({ primeiraVez = false } = {}) {
    try {
      const dados = await requisitar(`/api/tarefas/${encodeURIComponent(id)}`);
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

  function desenhar({ tarefa, destinos, checklist, historico, mensagens, arquivos, permissoes }) {
    const podeParticipar = permissoes?.pode_participar;

    // ---------- Topo ----------
    titulo.textContent = `#${tarefa.id} — ${tarefa.titulo}`;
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
        if (!iniciar && !confirm('Finalizar sua atribuição? Ela não poderá ser reaberta.')) return;
        botao.disabled = true;
        try {
          await requisitar(
            `/api/tarefas/${tarefa.id}/atribuicoes/${minha.atribuicao_id}/status`,
            { method: 'PATCH', body: JSON.stringify({ status: iniciar ? 'EM_ANDAMENTO' : 'CONCLUIDA' }) });
          if (!iniciar) toast('Tarefa finalizada', { tipo: 'sucesso', detalhe: `#${tarefa.id}` });
          await recarregar();
        } catch (erro) {
          toast('Não foi possível atualizar', { tipo: 'erro', detalhe: erro.message });
          botao.disabled = false;
        }
      });
      acoesTopo.append(botao);
    }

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
      elemento('p', {
        classe: textoDesc ? 'detalhe-texto' : 'detalhe-texto vazio-inline',
        texto: textoDesc || 'Sem descrição.'
      }));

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
            elemento('p', { texto: item.texto }));
        }
        return elemento('li', { classe: `conversa-evento evento-${item.acao.toLowerCase()}` },
          elemento('span', { classe: 'evento-ponto', attrs: { 'aria-hidden': 'true' } }),
          elemento('p', {},
            elemento('strong', { texto: item.autor ?? 'Sistema' }),
            ` ${fraseDoEvento(item)}`,
            elemento('time', { texto: formatarDataHora(item.criado_em) })));
      }));

    const caixaResposta = elemento('textarea', {
      attrs: { rows: '3', maxlength: '5000', placeholder: 'Escreva uma resposta…', 'aria-label': 'Resposta' }
    });
    const enviar = elemento('button', { classe: 'botao-acao', texto: 'Responder', attrs: { type: 'submit' } });
    const formResposta = elemento('form', { classe: 'detalhe-resposta' }, caixaResposta, enviar);

    formResposta.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      const texto = caixaResposta.value.trim();
      if (!texto) return caixaResposta.focus();
      enviar.disabled = true;
      try {
        await requisitar(`/api/tarefas/${tarefa.id}/mensagens`, {
          method: 'POST', body: JSON.stringify({ texto })
        });
        caixaResposta.value = '';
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
          })))));

    // ---------- Checklist ----------
    const feitos = checklist.filter((item) => item.concluido).length;
    const progresso = elemento('div', {
      classe: 'checklist-progresso',
      attrs: { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(checklist.length), 'aria-valuenow': String(feitos) }
    }, elemento('span', { attrs: { style: `width:${checklist.length ? (feitos / checklist.length) * 100 : 0}%` } }));

    const listaChecklist = elemento('ul', { classe: 'detalhe-checklist' },
      ...checklist.map((item) => {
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
        return elemento('li', { classe: item.concluido ? 'concluido' : '' },
          elemento('label', {}, caixa, elemento('span', { texto: item.texto })));
      }));

    const novoItem = elemento('input', {
      attrs: { maxlength: '255', placeholder: 'Adicionar item…', 'aria-label': 'Novo item do checklist' }
    });
    const formItem = elemento('form', { classe: 'checklist-novo' }, novoItem,
      elemento('button', { classe: 'link-acao', texto: 'Adicionar', attrs: { type: 'submit' } }));

    formItem.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      const texto = novoItem.value.trim();
      if (!texto) return;
      novoItem.disabled = true;
      try {
        await requisitar(`/api/tarefas/${tarefa.id}/checklist`, {
          method: 'POST', body: JSON.stringify({ texto })
        });
        await recarregar();
        dialog.querySelector('.checklist-novo input')?.focus();
      } catch (erro) {
        novoItem.disabled = false;
        toast('Item não adicionado', { tipo: 'erro', detalhe: erro.message });
      }
    });

    const secaoChecklist = painel(
      checklist.length ? `Checklist · ${feitos}/${checklist.length}` : 'Checklist',
      checklist.length ? progresso : null,
      checklist.length ? listaChecklist : elemento('p', { classe: 'vazio-inline', texto: 'Nenhum item.' }),
      podeParticipar ? formItem : null);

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

    corpo.replaceChildren(
      meta,
      elemento('div', { classe: 'detalhe-colunas' },
        elemento('div', { classe: 'detalhe-principal' }, descricao, secaoConversa),
        elemento('aside', { classe: 'detalhe-lateral' }, secaoResponsaveis, secaoChecklist, secaoAnexos)));

    const lista = dialog.querySelector('.detalhe-conversa');
    if (lista) lista.scrollTop = lista.scrollHeight;
  }

  await carregar({ primeiraVez: true });
}

