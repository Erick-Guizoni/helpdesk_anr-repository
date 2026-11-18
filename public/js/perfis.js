// Tela 12 — Cadastro de perfis (administrador).
// Um perfil pode enxergar todos os setores (gestor geral) e/ou receber tarefa
// em qualquer setor e assunto (coringa). ADMINISTRADOR e GESTOR são fixos.

import { requisitar } from '/js/api.js';
import { elemento, toast } from '/js/ui.js';
import { linhaCabecalho, ordenar, normalizar, barraBusca } from '/js/tabela-ordenavel.js';

let conteudoAtual = null;
const estado = { texto: '', situacao: '' };
const ordem = { coluna: '', direcao: 'asc' };

const COLUNAS = [
  { chave: 'id', rotulo: 'Código', valor: (p) => Number(p.id) },
  { chave: 'nome', rotulo: 'Nome' },
  { chave: 've_todos_setores', rotulo: 'Vê todos os setores', valor: (p) => (p.ve_todos_setores ? 'Sim' : 'Não') },
  { chave: 'recebe_qualquer_assunto', rotulo: 'Recebe de qualquer assunto', valor: (p) => (p.recebe_qualquer_assunto ? 'Sim' : 'Não') },
  { chave: 'usuarios_ativos', rotulo: 'Usuários ativos', valor: (p) => Number(p.usuarios_ativos) },
  { chave: 'acoes', rotulo: 'Ações', ordenavel: false }
];

function caixa(nome, marcado, titulo, explicacao) {
  const input = elemento('input', { attrs: { type: 'checkbox', name: nome } });
  input.checked = Boolean(marcado);
  return elemento('label', { classe: 'opcao-perfil' }, input,
    elemento('span', {},
      elemento('strong', { texto: titulo }),
      elemento('small', { texto: explicacao })));
}

function abrirFormulario(perfil = null) {
  const dialog = elemento('dialog', { classe: 'admin-dialog' });
  const nome = elemento('input', {
    attrs: { maxlength: '60', required: true, value: perfil?.nome ?? '', placeholder: 'Ex.: GESTORES GERAL', autocomplete: 'off' }
  });
  const veTudo = caixa('ve_todos_setores', perfil?.ve_todos_setores, 'Vê todos os setores',
    'Acompanha as tarefas de todos os setores (Consulta e aba Urgentes). O alerta das urgentes paradas vem só do próprio setor.');
  const recebeTudo = caixa('recebe_qualquer_assunto', perfil?.recebe_qualquer_assunto, 'Recebe de qualquer assunto',
    'Aparece como responsável em todos os setores e assuntos ao criar, atribuir ou encaminhar.');
  const erro = elemento('p', { classe: 'detalhe-erro', attrs: { role: 'alert' } });
  const cancelar = elemento('button', { texto: 'Cancelar', attrs: { type: 'button' } });
  const salvar = elemento('button', { classe: 'botao botao-principal', texto: 'Salvar', attrs: { type: 'submit' } });

  const form = elemento('form', {},
    elemento('h2', { texto: perfil ? `Editar perfil ${perfil.id}` : 'Cadastrar perfil' }),
    elemento('label', {}, 'Nome', nome),
    veTudo, recebeTudo,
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
    const dados = {
      nome: nome.value,
      ve_todos_setores: veTudo.querySelector('input').checked,
      recebe_qualquer_assunto: recebeTudo.querySelector('input').checked
    };
    try {
      const resposta = perfil
        ? await requisitar(`/api/perfis/${perfil.id}`, { method: 'PATCH', body: JSON.stringify(dados) })
        : await requisitar('/api/perfis', { method: 'POST', body: JSON.stringify(dados) });
      dialog.close();
      toast(resposta.mensagem, { tipo: 'sucesso', detalhe: resposta.perfil.nome });
      await carregarPerfis(conteudoAtual);
    } catch (falha) {
      erro.textContent = falha.message;
      salvar.disabled = false;
    }
  });

  dialog.showModal();
  nome.focus();
}

function selo(sim) {
  return elemento('span', { classe: `selo ${sim ? 'selo-concluida' : 'selo-neutro'}`, texto: sim ? 'Sim' : 'Não' });
}

export async function carregarPerfis(conteudo) {
  conteudoAtual = conteudo;
  const { perfis } = await requisitar('/api/perfis');

  const novo = elemento('button', { classe: 'botao botao-principal', texto: '+ Novo perfil', attrs: { type: 'button' } });
  novo.addEventListener('click', () => abrirFormulario());

  const cabecalho = elemento('thead');
  const corpo = elemento('tbody');
  const resultado = elemento('span', { classe: 'kanban-filtro-resultado', attrs: { 'aria-live': 'polite' } });

  function desenhar() {
    cabecalho.replaceChildren(linhaCabecalho(COLUNAS, ordem, desenhar));
    const termo = normalizar(estado.texto.trim());
    const visiveis = ordenar(perfis.filter((perfil) =>
      (!estado.situacao ||
        (estado.situacao === 'coringa' && (perfil.ve_todos_setores || perfil.recebe_qualquer_assunto))) &&
      (!termo || normalizar(perfil.nome).includes(termo) || String(perfil.id).startsWith(termo))
    ), COLUNAS, ordem);
    resultado.textContent = visiveis.length === perfis.length
      ? `${perfis.length} perfis`
      : `${visiveis.length} de ${perfis.length} perfis`;

    corpo.replaceChildren(...visiveis.map((perfil) => {
      let acoes;
      if (perfil.fixo) {
        acoes = elemento('span', { classe: 'dica-campo', texto: 'Regras próprias do sistema' });
      } else {
        acoes = elemento('button', { texto: 'Editar', attrs: { type: 'button' } });
        acoes.addEventListener('click', () => abrirFormulario(perfil));
      }
      return elemento('tr', {},
        elemento('td', { texto: String(perfil.id) }),
        elemento('td', { texto: perfil.nome }),
        elemento('td', {}, selo(perfil.ve_todos_setores)),
        elemento('td', {}, selo(perfil.recebe_qualquer_assunto)),
        elemento('td', { texto: String(perfil.usuarios_ativos) }),
        elemento('td', {}, acoes));
    }));
  }

  conteudo.replaceChildren(
    elemento('section', { classe: 'painel-admin' },
      elemento('div', { classe: 'admin-cabecalho' },
        elemento('div', {},
          elemento('h1', { texto: 'Perfis' }),
          elemento('p', {
            classe: 'admin-dica',
            texto: 'O perfil define o que a pessoa enxerga. Para dar um perfil a alguém, edite o usuário na aba Usuários.'
          })),
        novo),
      barraBusca(estado, 'Nome ou código', [['', 'Todos'], ['coringa', 'Com acesso ampliado']], resultado, desenhar),
      elemento('div', { classe: 'admin-tabela-rolagem' },
        elemento('table', { classe: 'admin-tabela admin-tabela-compacta' }, cabecalho, corpo))));

  desenhar();
}
