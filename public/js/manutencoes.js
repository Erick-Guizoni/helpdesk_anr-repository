// Aba "Manutenções" (só administradores): agenda manutenções e mostra o
// histórico (que serve também de histórico de melhorias do sistema).
// Ao agendar, todos os usuários são avisados; no período, o sistema fica
// indisponível para quem não é administrador (robô ferreiro na tela).

import { requisitar } from '/js/api.js';
import { elemento, toast } from '/js/ui.js';

const ROTULO = { AGENDADA: 'Agendada', EM_ANDAMENTO: 'Em andamento', CONCLUIDA: 'Concluída', CANCELADA: 'Cancelada' };

function hojeIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function iconeCone() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icone');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = '<use href="#i-cone"/>';
  return svg;
}

function quando(m) {
  const base = m.data_inicio === m.data_fim
    ? `${m.data_inicio} · ${m.hora_inicio} às ${m.hora_fim}`
    : `${m.data_inicio} ${m.hora_inicio} até ${m.data_fim} ${m.hora_fim}`;
  if (m.encerrada_as) return `${base} (encerrada às ${m.encerrada_as.slice(11)})`;
  if (m.cancelada_as) return `${base} (cancelada em ${m.cancelada_as})`;
  return base;
}

export async function carregarManutencoes(conteudo) {
  const recarregar = () => carregarManutencoes(conteudo);
  const { manutencoes } = await requisitar('/api/manutencoes');

  // ---------- Formulário ----------
  const titulo = elemento('input', { attrs: { maxlength: '150', required: true, placeholder: 'Ex.: Atualização do Helpdesk (novas telas)' } });
  const descricao = elemento('textarea', { attrs: { maxlength: '5000', placeholder: 'O que será feito / melhorias desta versão.\nLinhas começando com - viram lista.\nDepois de concluída, cada usuário vê este texto uma vez na janela Novidades.' } });
  const dataInicio = elemento('input', { attrs: { type: 'date', required: true, value: hojeIso(), min: hojeIso() } });
  const horaInicio = elemento('input', { attrs: { type: 'time', required: true, value: '17:00' } });
  const dataFim = elemento('input', { attrs: { type: 'date', required: true, value: hojeIso(), min: hojeIso() } });
  const horaFim = elemento('input', { attrs: { type: 'time', required: true, value: '22:00' } });
  const erro = elemento('p', { classe: 'manut-erro', attrs: { role: 'alert' } });
  const agendar = elemento('button', { classe: 'botao-acao', texto: 'Agendar manutenção', attrs: { type: 'submit' } });
  const tituloForm = elemento('h2', { texto: 'Agendar manutenção' });
  const dicaForm = elemento('p', { classe: 'manut-dica', texto: 'Todos os usuários são avisados agora e 15 minutos antes. No período, só administradores conseguem usar o sistema; os demais veem a tela de manutenção.' });
  const sairEdicao = elemento('button', { classe: 'botao-secundario', texto: 'Cancelar edição', attrs: { type: 'button', hidden: true } });
  // Manutenção sendo editada (null = agendando uma nova).
  let editando = null;

  function entrarEdicao(m) {
    editando = m;
    const andamento = m.situacao === 'EM_ANDAMENTO';
    tituloForm.textContent = `Editar manutenção #${m.id}`;
    titulo.value = m.titulo;
    descricao.value = m.descricao ?? '';
    for (const campo of [dataInicio, dataFim]) campo.removeAttribute('min');
    dataInicio.value = m.data_inicio_iso; horaInicio.value = m.hora_inicio;
    dataFim.value = m.data_fim_iso; horaFim.value = m.hora_fim;
    // Em andamento: já começou, o início não muda; o término pode mudar.
    dataInicio.disabled = andamento; horaInicio.disabled = andamento;
    dicaForm.textContent = andamento
      ? 'Em andamento: o início fica como está. Mude o término para estender ou encurtar; todos são avisados do novo horário.'
      : 'Se mudar o horário, todos os usuários são avisados de novo e o aviso de 15 minutos vale para o horário novo.';
    agendar.textContent = 'Salvar alterações';
    sairEdicao.hidden = false;
    erro.textContent = '';
    form.closest('.manut-grade')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    titulo.focus();
  }
  dataInicio.addEventListener('change', () => {
    if (!dataFim.value || dataFim.value < dataInicio.value) dataFim.value = dataInicio.value;
    dataFim.min = dataInicio.value;
  });

  const form = elemento('form', { classe: 'painel-admin manut-form' },
    tituloForm,
    elemento('label', {}, 'O que será feito *', titulo),
    elemento('label', {}, 'Detalhes / melhorias', descricao),
    elemento('label', {}, 'Início *', elemento('div', { classe: 'manut-datas' }, dataInicio, horaInicio)),
    elemento('label', {}, 'Término *', elemento('div', { classe: 'manut-datas' }, dataFim, horaFim)),
    dicaForm,
    erro,
    elemento('div', { classe: 'manut-form-acoes' }, sairEdicao, agendar));
  sairEdicao.addEventListener('click', () => recarregar());

  form.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    erro.textContent = '';
    agendar.disabled = true;
    try {
      const { mensagem } = await requisitar(editando ? `/api/manutencoes/${editando.id}` : '/api/manutencoes', {
        method: editando ? 'PATCH' : 'POST',
        body: JSON.stringify({
          titulo: titulo.value, descricao: descricao.value,
          data_inicio: dataInicio.value, hora_inicio: horaInicio.value,
          data_fim: dataFim.value, hora_fim: horaFim.value
        })
      });
      toast(mensagem, { tipo: 'sucesso' });
      await recarregar();
    } catch (e) {
      erro.textContent = e.message;
      agendar.disabled = false;
    }
  });

  // ---------- Lista ----------
  function cartao(m) {
    const lado = elemento('div', { classe: 'manut-lado' },
      elemento('span', { classe: `manut-situacao ${m.situacao}`, texto: ROTULO[m.situacao] ?? m.situacao }));
    const acao = m.situacao === 'AGENDADA' ? ['cancelar', 'Cancelar', 'Cancelar esta manutenção? Todos serão avisados de que ela não vai acontecer.']
      : m.situacao === 'EM_ANDAMENTO' ? ['encerrar', 'Concluir manutenção', 'Concluir a manutenção agora? O sistema é liberado para todos na hora.']
        : null;
    if (['AGENDADA', 'EM_ANDAMENTO'].includes(m.situacao)) {
      const editar = elemento('button', { classe: 'botao-secundario', texto: 'Editar', attrs: { type: 'button', title: 'Mudar horários e textos' } });
      editar.addEventListener('click', () => entrarEdicao(m));
      lado.append(editar);
    }
    if (acao) {
      const botao = elemento('button', {
        classe: acao[0] === 'encerrar' ? 'botao-acao botao-concluir-manutencao' : 'botao-secundario',
        texto: acao[1], attrs: { type: 'button' }
      });
      botao.addEventListener('click', async () => {
        if (!window.confirm(acao[2])) return;
        botao.disabled = true;
        try {
          const { mensagem } = await requisitar(`/api/manutencoes/${m.id}/${acao[0]}`, { method: 'POST' });
          toast(mensagem, { tipo: 'sucesso' });
          await recarregar();
        } catch (e) {
          toast('Não foi possível concluir', { tipo: 'erro', detalhe: e.message });
          botao.disabled = false;
        }
      });
      lado.append(botao);
    }
    return elemento('article', { classe: `manut-item ${m.situacao}` },
      iconeCone(),
      elemento('h3', { texto: m.titulo }),
      lado,
      elemento('p', { classe: 'manut-quando', texto: quando(m) }),
      m.descricao ? elemento('p', { classe: 'manut-descricao', texto: m.descricao }) : '',
      elemento('p', { classe: 'manut-autor', texto: `Agendada por ${m.criado_por_nome}` }));
  }

  const ativas = manutencoes.filter((m) => ['EM_ANDAMENTO', 'AGENDADA'].includes(m.situacao))
    .sort((a, b) => new Date(a.inicio_em) - new Date(b.inicio_em));
  const historico = manutencoes.filter((m) => !['EM_ANDAMENTO', 'AGENDADA'].includes(m.situacao));

  const lista = elemento('section', { classe: 'manut-lista' },
    elemento('h2', { texto: 'Próximas e em andamento' }),
    ...(ativas.length ? ativas.map(cartao) : [elemento('p', { classe: 'vazio-inline', texto: 'Nenhuma manutenção agendada.' })]),
    elemento('h2', { classe: 'manut-secao', texto: 'Histórico de manutenções e melhorias' }),
    ...(historico.length ? historico.map(cartao) : [elemento('p', { classe: 'vazio-inline', texto: 'Ainda não há histórico.' })]));

  conteudo.replaceChildren(
    elemento('section', { classe: 'pagina-manutencoes' },
      elemento('div', { classe: 'admin-cabecalho' },
        elemento('div', {},
          elemento('h1', { texto: 'Manutenções' }),
          elemento('p', { classe: 'admin-dica', texto: 'Agende janelas de manutenção do sistema. Elas ficam registradas como histórico de melhorias.' }))),
      elemento('div', { classe: 'manut-grade' }, form, lista)));
}
