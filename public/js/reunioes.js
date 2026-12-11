// Telas 8, 9 e 10 — Reuniões.
//   8  lista: Hoje, Próximas, Aguardando conclusão, Encerradas
//   9  modal "Agendar": motivo, descrição, responsável, colaboradores, data, horário, link
//   10 modal de detalhe: dados, participantes, observação, concluir ou cancelar

import { requisitar } from '/js/api.js';
import { elemento, toast, hojeLocal } from '/js/ui.js';

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

let conteudoAtual = null;
let usuarioAtual = null;
let pessoasCache = null;

async function pessoas() {
  pessoasCache ??= (await requisitar('/api/reunioes/pessoas')).pessoas;
  return pessoasCache;
}

function horario(r) {
  return r.hora_fim ? `${r.hora_inicio} – ${r.hora_fim}` : r.hora_inicio;
}

function dataPorExtenso(dia) {
  const [ano, mes, d] = dia.split('-').map(Number);
  return new Date(ano, mes - 1, d).toLocaleDateString('pt-BR', {
    weekday: 'long', day: 'numeric', month: 'long'
  });
}

function seloReuniao(r) {
  if (r.status === 'CONCLUIDA') return elemento('span', { classe: 'selo selo-concluida', texto: 'Concluída' });
  if (r.status === 'CANCELADA') return elemento('span', { classe: 'selo selo-neutro', texto: 'Cancelada' });
  if (r.passou) return elemento('span', { classe: 'selo selo-atrasada', texto: 'Aguardando conclusão' });
  if (r.hoje) return elemento('span', { classe: 'selo selo-reuniao', texto: 'Hoje' });
  return null;
}

// Só abre link http(s); o banco já recusa outros, isto é uma segunda trava.
function linkSeguro(link) {
  return /^https?:\/\//i.test(link ?? '') ? link : null;
}

function linhaReuniao(r) {
  const [, mes, dia] = r.data.split('-');

  const linha = elemento('div', {
    classe: `linha-reuniao${r.status !== 'AGENDADA' ? ' encerrada' : ''}`,
    attrs: { role: 'button', tabindex: '0', 'aria-label': `Abrir reunião: ${r.titulo}` }
  },
  elemento('span', { classe: 'reuniao-data', attrs: { 'aria-hidden': 'true' } },
    elemento('strong', { texto: dia }),
    elemento('small', { texto: MESES.at(Number(mes) - 1) })),
  elemento('span', { classe: 'reuniao-principal' },
    elemento('strong', { texto: r.titulo }),
    elemento('small', {
      texto: `Responsável: ${r.responsavel} · ${r.total_participantes} colaborador${r.total_participantes === 1 ? '' : 'es'}`
    })),
  elemento('span', { classe: 'reuniao-horario', texto: horario(r) }),
  elemento('span', { classe: 'reuniao-selos' }, seloReuniao(r)));

  const link = linkSeguro(r.link);
  if (link && r.status === 'AGENDADA') {
    const entrar = elemento('a', {
      classe: 'botao-entrar',
      texto: 'Entrar',
      attrs: { href: link, target: '_blank', rel: 'noopener noreferrer' }
    });
    entrar.addEventListener('click', (evento) => evento.stopPropagation());
    linha.append(entrar);
  } else {
    linha.append(elemento('span'));
  }

  const abrir = () => abrirDetalheReuniao(r.id);
  linha.addEventListener('click', abrir);
  linha.addEventListener('keydown', (evento) => {
    if (evento.key === 'Enter' || evento.key === ' ') { evento.preventDefault(); abrir(); }
  });

  return linha;
}

function secao(titulo, itens, vazio) {
  if (!itens.length && !vazio) return null;
  return elemento('section', { classe: 'reunioes-secao' },
    elemento('h2', { texto: `${titulo}${itens.length ? ` (${itens.length})` : ''}` }),
    itens.length
      ? elemento('div', { classe: 'reunioes-lista' }, ...itens.map(linhaReuniao))
      : elemento('p', { classe: 'vazio-inline', texto: vazio }));
}

async function recarregar() {
  if (!conteudoAtual?.isConnected || !conteudoAtual.querySelector('.tela-reunioes')) return;
  await carregarReunioes(conteudoAtual, usuarioAtual);
}

export async function carregarReunioes(conteudo, usuario) {
  conteudoAtual = conteudo;
  usuarioAtual = usuario;

  const { agendadas, encerradas } = await requisitar('/api/reunioes');

  const hoje = agendadas.filter((r) => r.hoje && !r.passou);
  const proximas = agendadas.filter((r) => !r.hoje && !r.passou);
  const aguardando = agendadas.filter((r) => r.passou);

  const agendar = elemento('button', {
    classe: 'botao-agendar', texto: 'Agendar +', attrs: { type: 'button' }
  });
  agendar.addEventListener('click', () => abrirAgendar());

  const lateral = elemento('aside', { classe: 'reunioes-lateral' },
    elemento('span', { classe: 'reunioes-icone', attrs: { 'aria-hidden': 'true' } }),
    elemento('p', { texto: 'Gerencie sua agenda, organize seu tempo.' }),
    agendar);
  lateral.querySelector('.reunioes-icone').innerHTML =
    '<svg class="icone" viewBox="0 0 24 24"><use href="#i-reunioes"/></svg>';

  conteudo.replaceChildren(
    elemento('div', { classe: 'tela-reunioes' },
      elemento('header', { classe: 'tela-cabecalho' },
        elemento('div', {},
          elemento('h1', { texto: 'Reuniões' }),
          elemento('p', { texto: 'Reuniões em que você é responsável, colaborador ou que você agendou.' }))),
      elemento('div', { classe: 'reunioes-corpo' },
        lateral,
        elemento('div', {},
          secao('Hoje', hoje, 'Nenhuma reunião hoje.'),
          secao('Próximas', proximas, 'Nada agendado para os próximos dias.'),
          secao('Aguardando conclusão', aguardando),
          secao('Encerradas nos últimos 60 dias', encerradas)))));
}

// ---------------------------------------------------------------------------
// Tela 9 — Agendar
// ---------------------------------------------------------------------------
function campo(rotulo, controle, classe = '') {
  return elemento('label', { classe: `campo ${classe}`.trim() },
    elemento('span', { texto: rotulo }), controle);
}

// Sem argumento: agendar. Com a reunião: editar (mesmo formulário, já
// preenchido; ao salvar os participantes são avisados da mudança).
export async function abrirAgendar(reuniao = null) {
  if (document.querySelector('#modal-agendar')) return;
  const editando = Boolean(reuniao);
  const lista = [...await pessoas()];
  // Quem já está na reunião aparece mesmo se tiver sido inativado.
  if (editando) {
    for (const p of [{ id: reuniao.responsavel_id, nome: reuniao.responsavel, setor: '' }, ...reuniao.participantes]) {
      if (!lista.some((x) => x.id === Number(p.id))) lista.push({ ...p, id: Number(p.id) });
    }
  }

  const dialog = elemento('dialog', { classe: 'modal-reuniao', attrs: { id: 'modal-agendar' } });

  const titulo = elemento('input', { attrs: { maxlength: '180', required: true, placeholder: 'Ex.: Reunião de organização gerentes' } });
  const descricao = elemento('textarea', { attrs: { rows: '6', maxlength: '5000', placeholder: 'Pauta, objetivo, o que levar…' } });
  const responsavel = elemento('select', { attrs: { required: true } },
    ...lista.map((p) => elemento('option', { texto: `${p.nome} · ${p.setor}`, attrs: { value: p.id } })));
  responsavel.value = String(editando ? reuniao.responsavel_id : usuarioAtual?.id ?? '');

  const data = elemento('input', { attrs: { type: 'date', required: true, min: hojeLocal(), value: hojeLocal() } });
  if (editando) {
    titulo.value = reuniao.titulo;
    descricao.value = reuniao.descricao ?? '';
    data.value = reuniao.data;
    // Reunião que já passou da data: deixa corrigir sem travar o mínimo.
    if (reuniao.data < hojeLocal()) data.removeAttribute('min');
  }
  const inicio = elemento('input', { attrs: { type: 'time', required: true } });
  const fim = elemento('input', { attrs: { type: 'time' } });
  const link = elemento('input', { attrs: { type: 'url', maxlength: '500', placeholder: 'https://…' } });

  // Colaboradores: busca + chips dos escolhidos + lista com caixas de seleção.
  const escolhidos = new Set(editando ? reuniao.participantes.map((p) => Number(p.id)) : []);
  const chips = elemento('div', { classe: 'chips' });
  const busca = elemento('input', {
    attrs: { type: 'search', placeholder: 'Buscar por nome ou setor', 'aria-label': 'Buscar colaboradores' }
  });
  const opcoes = elemento('div', { classe: 'opcoes-pessoas', attrs: { role: 'group', 'aria-label': 'Colaboradores' } });

  function desenharChips() {
    chips.replaceChildren(...[...escolhidos].map((id) => {
      const pessoa = lista.find((p) => p.id === id);
      const remover = elemento('button', {
        texto: '×', attrs: { type: 'button', 'aria-label': `Remover ${pessoa.nome}` }
      });
      remover.addEventListener('click', () => {
        escolhidos.delete(id);
        desenharChips();
        desenharOpcoes();
      });
      return elemento('span', { classe: 'chip' }, pessoa.nome, remover);
    }));
    if (!escolhidos.size) chips.append(elemento('span', { classe: 'chips-vazio', texto: 'Ninguém escolhido ainda' }));
  }

  function desenharOpcoes() {
    const termo = busca.value.trim().toLowerCase();
    const responsavelId = Number(responsavel.value);
    const filtradas = lista.filter((p) =>
      p.id !== responsavelId &&
      (!termo || `${p.nome} ${p.setor}`.toLowerCase().includes(termo)));

    opcoes.replaceChildren(...filtradas.map((p) => {
      const caixa = elemento('input', { attrs: { type: 'checkbox' } });
      caixa.checked = escolhidos.has(p.id);
      caixa.addEventListener('change', () => {
        if (caixa.checked) escolhidos.add(p.id); else escolhidos.delete(p.id);
        desenharChips();
      });
      return elemento('label', { classe: 'opcao-pessoa' }, caixa,
        elemento('span', { texto: p.nome }), elemento('small', { texto: p.setor }));
    }));
    if (!filtradas.length) opcoes.append(elemento('p', { classe: 'vazio-inline', texto: 'Ninguém encontrado.' }));
  }

  busca.addEventListener('input', desenharOpcoes);
  responsavel.addEventListener('change', () => {
    escolhidos.delete(Number(responsavel.value));
    desenharChips();
    desenharOpcoes();
  });
  desenharChips();
  desenharOpcoes();
  if (editando) {
    inicio.value = reuniao.hora_inicio;
    fim.value = reuniao.hora_fim ?? '';
    link.value = reuniao.link ?? '';
  }

  const mensagem = elemento('p', { classe: 'detalhe-erro', attrs: { role: 'alert' } });
  const cancelar = elemento('button', { classe: 'botao-secundario', texto: 'Cancelar', attrs: { type: 'button' } });
  const salvar = elemento('button', {
    classe: 'botao-acao botao-finalizar',
    texto: editando ? 'Salvar alterações' : 'Agendar',
    attrs: { type: 'submit' }
  });
  const fechar = elemento('button', { classe: 'detalhe-fechar', texto: '×', attrs: { type: 'button', 'aria-label': 'Fechar' } });

  const form = elemento('form', { classe: 'form-reuniao' },
    elemento('header', { classe: 'modal-reuniao-topo' },
      elemento('h2', { texto: editando ? 'Editar reunião' : 'Agendar reunião' }), fechar),
    elemento('div', { classe: 'form-reuniao-grade' },
      elemento('div', { classe: 'form-reuniao-coluna' },
        campo('Motivo *', titulo),
        campo('Descrição', descricao),
        campo('Link', link)),
      elemento('div', { classe: 'form-reuniao-coluna' },
        campo('Responsável pela reunião *', responsavel),
        elemento('div', { classe: 'campo' },
          elemento('span', { texto: 'Colaboradores' }), chips, busca, opcoes),
        elemento('div', { classe: 'form-reuniao-datas' },
          campo('Data *', data), campo('Início *', inicio), campo('Término', fim)))),
    mensagem,
    editando
      ? elemento('p', { classe: 'modal-dica', texto: 'Ao salvar, o responsável e os colaboradores são avisados do que mudou.' })
      : null,
    elemento('footer', { classe: 'modal-acoes' }, cancelar, salvar));

  dialog.append(form);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove());
  cancelar.addEventListener('click', () => dialog.close());
  fechar.addEventListener('click', () => dialog.close());

  form.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    mensagem.textContent = '';
    salvar.disabled = true;
    try {
      const resposta = await requisitar(editando ? `/api/reunioes/${reuniao.id}` : '/api/reunioes', {
        method: editando ? 'PUT' : 'POST',
        body: JSON.stringify({
          titulo: titulo.value,
          descricao: descricao.value,
          responsavel_id: Number(responsavel.value),
          participantes: [...escolhidos],
          // Versão que a pessoa abriu: se outra pessoa salvar antes, o servidor avisa.
          ...(editando ? { versao: reuniao.alteracoes?.[0]?.id ?? 0 } : {}),
          data: data.value,
          hora_inicio: inicio.value,
          hora_fim: fim.value || null,
          link: link.value.trim()
        })
      });
      dialog.close();
      if (editando) {
        toast(resposta.alterado ? 'Reunião alterada' : 'Nada mudou', {
          tipo: resposta.alterado ? 'sucesso' : 'info',
          detalhe: resposta.alterado ? 'Os participantes foram avisados.' : titulo.value
        });
        aoSalvarEdicao?.();
      } else {
        toast('Reunião agendada', { tipo: 'sucesso', detalhe: titulo.value });
      }
      await recarregar();
    } catch (erro) {
      mensagem.textContent = erro.message;
      salvar.disabled = false;
    }
  });

  dialog.showModal();
  titulo.focus();
}

// ---------------------------------------------------------------------------
// Tela 10 — Detalhe
let aoSalvarEdicao = null;
// ---------------------------------------------------------------------------
export async function abrirDetalheReuniao(id) {
  if (document.querySelector('#modal-detalhe-reuniao')) return;

  const dialog = elemento('dialog', { classe: 'modal-reuniao', attrs: { id: 'modal-detalhe-reuniao' } });
  dialog.append(elemento('p', { classe: 'vazio', texto: 'Carregando…' }));
  document.body.append(dialog);
  dialog.addEventListener('close', () => { dialog.remove(); recarregar(); });
  dialog.addEventListener('click', (evento) => { if (evento.target === dialog) dialog.close(); });
  dialog.showModal();

  async function desenhar() {
    const { reuniao: r } = await requisitar(`/api/reunioes/${id}`);
    const agendada = r.status === 'AGENDADA';
    const fechar = elemento('button', { classe: 'detalhe-fechar', texto: '×', attrs: { type: 'button', 'aria-label': 'Fechar' } });
    fechar.addEventListener('click', () => dialog.close());

    const meta = elemento('div', { classe: 'detalhe-meta' },
      ...[
        ['Data', dataPorExtenso(r.data)],
        ['Horário', horario(r)],
        ['Responsável', r.responsavel],
        ['Agendada por', r.criado_por_nome]
      ].map(([rotulo, valor]) => elemento('div', { classe: 'detalhe-meta-item' },
        elemento('span', { texto: rotulo }), elemento('strong', { texto: valor }))));

    const link = linkSeguro(r.link);
    const blocoLink = link
      ? elemento('p', { classe: 'reuniao-link' },
          elemento('a', { texto: link, attrs: { href: link, target: '_blank', rel: 'noopener noreferrer' } }))
      : null;

    const observacao = elemento('textarea', {
      attrs: {
        rows: '5', maxlength: '5000',
        placeholder: r.pode_gerenciar ? 'Decisões, combinados, próximos passos…' : 'Sem observação.',
        readonly: r.pode_gerenciar ? null : true,
        'aria-label': 'Observação'
      }
    });
    observacao.value = r.observacao ?? '';

    const acoes = elemento('footer', { classe: 'modal-acoes' });

    async function alterar(corpo, sucesso) {
      acoes.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      try {
        await requisitar(`/api/reunioes/${id}`, { method: 'PATCH', body: JSON.stringify(corpo) });
        toast(sucesso, { tipo: 'sucesso', detalhe: r.titulo });
        await desenhar();
      } catch (erro) {
        toast('Não foi possível salvar', { tipo: 'erro', detalhe: erro.message });
        acoes.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      }
    }

    if (r.pode_gerenciar) {
      if (agendada) {
        const cancelar = elemento('button', { classe: 'botao-secundario botao-perigo', texto: 'Cancelar reunião', attrs: { type: 'button' } });
        cancelar.addEventListener('click', () => {
          if (confirm('Cancelar esta reunião? Os colaboradores serão avisados.')) {
            alterar({ status: 'CANCELADA', observacao: observacao.value }, 'Reunião cancelada');
          }
        });
        const concluir = elemento('button', { classe: 'botao-acao botao-finalizar', texto: 'Concluir reunião', attrs: { type: 'button' } });
        concluir.addEventListener('click', () =>
          alterar({ status: 'CONCLUIDA', observacao: observacao.value }, 'Reunião concluída'));
        acoes.append(cancelar, concluir);
      }
      if (agendada) {
        const editar = elemento('button', { classe: 'botao-secundario', texto: '✎ Editar reunião', attrs: { type: 'button' } });
        editar.addEventListener('click', () => {
          aoSalvarEdicao = () => desenhar().catch(() => {});
          abrirAgendar(r);
        });
        acoes.prepend(editar);
      }
      const salvar = elemento('button', { classe: 'botao-acao', texto: 'Salvar observação', attrs: { type: 'button' } });
      salvar.addEventListener('click', () => alterar({ observacao: observacao.value }, 'Observação salva'));
      acoes.append(salvar);
    }

    dialog.replaceChildren(
      elemento('header', { classe: 'modal-reuniao-topo' },
        elemento('div', {},
          elemento('div', { classe: 'detalhe-selos' }, seloReuniao(r)),
          elemento('h2', { texto: r.titulo })),
        fechar),
      elemento('div', { classe: 'modal-reuniao-corpo' },
        meta,
        blocoLink,
        r.descricao ? elemento('section', { classe: 'detalhe-painel' },
          elemento('h3', { texto: 'Descrição' }),
          elemento('p', { classe: 'detalhe-texto', texto: r.descricao })) : null,
        elemento('section', { classe: 'detalhe-painel' },
          elemento('h3', { texto: `Colaboradores (${r.participantes.length})` }),
          r.participantes.length
            ? elemento('div', { classe: 'chips' },
                ...r.participantes.map((p) => elemento('span', { classe: 'chip', texto: `${p.nome} · ${p.setor}` })))
            : elemento('p', { classe: 'vazio-inline', texto: 'Só o responsável.' })),
        elemento('section', { classe: 'detalhe-painel' },
          elemento('h3', { texto: 'Observação' }), observacao),
        r.alteracoes?.length
          ? elemento('section', { classe: 'detalhe-painel' },
              elemento('h3', { texto: `Alterações (${r.alteracoes.length})` }),
              elemento('ul', { classe: 'reuniao-alteracoes' },
                ...r.alteracoes.map((a) => elemento('li', {},
                  elemento('div', { classe: 'reuniao-alteracao-topo' },
                    elemento('strong', { texto: a.autor }),
                    elemento('small', { texto: new Date(a.criado_em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) })),
                  ...a.detalhes.split('\n').map((linha) => elemento('span', { texto: linha }))))))
          : null),
      acoes);
  }

  try {
    await desenhar();
  } catch (erro) {
    dialog.replaceChildren(elemento('p', { classe: 'vazio', texto: erro.message }));
  }
}
