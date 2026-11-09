// Tela 12 — Cadastro de setores (administrador).
// O código é gerado sozinho. Todo setor novo já vem com o assunto
// "Outros Assuntos", então pode receber tarefas na hora; assuntos próprios e
// responsáveis se configuram em "Responsáveis por assunto".

import { requisitar } from '/js/api.js';
import { elemento, toast } from '/js/ui.js';
import { linhaCabecalho, ordenar, normalizar, barraBusca } from '/js/tabela-ordenavel.js';

let conteudoAtual = null;
const estado = { texto: '', situacao: '' };
const ordem = { coluna: '', direcao: 'asc' };

const COLUNAS = [
  { chave: 'id', rotulo: 'Código', valor: (s) => Number(s.id) },
  { chave: 'nome', rotulo: 'Nome' },
  { chave: 'usuarios_ativos', rotulo: 'Usuários ativos', valor: (s) => Number(s.usuarios_ativos) },
  { chave: 'gestores', rotulo: 'Gestores', valor: (s) => Number(s.gestores) },
  { chave: 'assuntos', rotulo: 'Assuntos', valor: (s) => Number(s.assuntos) },
  { chave: 'ativo', rotulo: 'Situação', valor: (s) => (s.ativo ? 'Ativo' : 'Inativo') },
  { chave: 'acoes', rotulo: 'Ações', ordenavel: false }
];

function abrirFormulario(setor = null) {
  const dialog = elemento('dialog', { classe: 'admin-dialog' });
  const nome = elemento('input', {
    attrs: { maxlength: '60', required: true, value: setor?.nome ?? '', placeholder: 'Ex.: JURÍDICO', autocomplete: 'off' }
  });
  const erro = elemento('p', { classe: 'detalhe-erro', attrs: { role: 'alert' } });
  const cancelar = elemento('button', { texto: 'Cancelar', attrs: { type: 'button' } });
  const salvar = elemento('button', { classe: 'botao botao-principal', texto: 'Salvar', attrs: { type: 'submit' } });

  const form = elemento('form', {},
    elemento('h2', { texto: setor ? `Editar setor ${setor.id}` : 'Cadastrar setor' }),
    elemento('label', {}, 'Nome', nome,
      elemento('small', {
        classe: 'dica-campo',
        texto: setor
          ? 'O nome é gravado em maiúsculas, como os demais setores.'
          : 'O código é gerado sozinho. O setor já nasce com o assunto "Outros Assuntos" para poder receber tarefas.'
      })),
    erro,
    elemento('div', { classe: 'admin-form-acoes' }, cancelar, salvar));

  dialog.append(form);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove());
  cancelar.addEventListener('click', () => dialog.close());

  form.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    salvar.disabled = true;
    erro.textContent = '';
    try {
      const resposta = setor
        ? await requisitar(`/api/setores/${setor.id}`, { method: 'PATCH', body: JSON.stringify({ nome: nome.value }) })
        : await requisitar('/api/setores', { method: 'POST', body: JSON.stringify({ nome: nome.value }) });
      dialog.close();
      toast(resposta.mensagem, { tipo: 'sucesso', detalhe: `${resposta.setor.id} — ${resposta.setor.nome}` });
      await carregarSetores(conteudoAtual);
    } catch (falha) {
      erro.textContent = falha.message;
      salvar.disabled = false;
    }
  });

  dialog.showModal();
  nome.focus();
}

async function mudarAtivo(setor) {
  const acao = setor.ativo ? 'Desativar' : 'Reativar';
  if (!confirm(`${acao} o setor ${setor.nome}?`)) return;
  try {
    const resposta = await requisitar(`/api/setores/${setor.id}`, {
      method: 'PATCH', body: JSON.stringify({ ativo: !setor.ativo })
    });
    toast(resposta.mensagem, { tipo: 'sucesso', detalhe: setor.nome });
    await carregarSetores(conteudoAtual);
  } catch (erro) {
    toast(`Não foi possível ${acao.toLowerCase()}`, { tipo: 'erro', detalhe: erro.message });
  }
}

export async function carregarSetores(conteudo) {
  conteudoAtual = conteudo;
  const { setores } = await requisitar('/api/setores');

  const novo = elemento('button', { classe: 'botao botao-principal', texto: '+ Novo setor', attrs: { type: 'button' } });
  novo.addEventListener('click', () => abrirFormulario());

  const cabecalho = elemento('thead');
  const corpo = elemento('tbody');
  const resultado = elemento('span', { classe: 'kanban-filtro-resultado', attrs: { 'aria-live': 'polite' } });

  function desenhar() {
    cabecalho.replaceChildren(linhaCabecalho(COLUNAS, ordem, desenhar));
    const termo = normalizar(estado.texto.trim());
    const visiveis = ordenar(setores.filter((setor) =>
      (!estado.situacao || (estado.situacao === 'ativos') === setor.ativo) &&
      (!termo || normalizar(setor.nome).includes(termo) || String(setor.id).startsWith(termo))
    ), COLUNAS, ordem);
    resultado.textContent = visiveis.length === setores.length
      ? `${setores.length} setores`
      : `${visiveis.length} de ${setores.length} setores`;

    corpo.replaceChildren(...visiveis.map((setor) => {
      const editar = elemento('button', { texto: 'Editar', attrs: { type: 'button' } });
      editar.addEventListener('click', () => abrirFormulario(setor));
      const ativar = elemento('button', { texto: setor.ativo ? 'Desativar' : 'Reativar', attrs: { type: 'button' } });
      ativar.addEventListener('click', () => mudarAtivo(setor));

      const semGestor = setor.ativo && Number(setor.gestores) === 0;
      return elemento('tr', { classe: setor.ativo ? '' : 'inativo' },
        elemento('td', { texto: String(setor.id) }),
        elemento('td', { texto: setor.nome }),
        elemento('td', { texto: String(setor.usuarios_ativos) }),
        elemento('td', {},
          semGestor
            ? elemento('span', {
                classe: 'selo selo-atrasada',
                texto: 'Sem gestor',
                attrs: { title: 'Sem gestor, ninguém é avisado das urgentes paradas deste setor.' }
              })
            : String(setor.gestores)),
        elemento('td', { texto: String(setor.assuntos) }),
        elemento('td', {}, elemento('span', {
          classe: `selo ${setor.ativo ? 'selo-concluida' : 'selo-neutro'}`,
          texto: setor.ativo ? 'Ativo' : 'Inativo'
        })),
        elemento('td', {}, editar, ativar));
    }));
  }

  conteudo.replaceChildren(
    elemento('section', { classe: 'painel-admin' },
      elemento('div', { classe: 'admin-cabecalho' },
        elemento('div', {},
          elemento('h1', { texto: 'Setores' }),
          elemento('p', {
            classe: 'admin-dica',
            texto: 'Setores que recebem tarefas. Só dá para desativar um setor sem usuários ativos. Assuntos e responsáveis ficam em "Responsáveis por assunto".'
          })),
        novo),
      barraBusca(estado, 'Nome ou código', [['', 'Todos'], ['ativos', 'Ativos'], ['inativos', 'Inativos']], resultado, desenhar),
      elemento('div', { classe: 'admin-tabela-rolagem' },
        elemento('table', { classe: 'admin-tabela admin-tabela-compacta' }, cabecalho, corpo))));

  desenhar();
}
