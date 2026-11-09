// Tela 12 — Cadastro de empresas (administrador).

import { requisitar } from '/js/api.js';
import { elemento, toast } from '/js/ui.js';
import { linhaCabecalho, ordenar, normalizar, barraBusca } from '/js/tabela-ordenavel.js';

let conteudoAtual = null;

function abrirFormulario(empresa = null) {
  const dialog = elemento('dialog', { classe: 'admin-dialog' });
  const codigo = elemento('input', {
    attrs: { type: 'number', min: '1', max: '99999', required: true, value: empresa?.id ?? '', readonly: empresa ? true : null }
  });
  const nome = elemento('input', { attrs: { maxlength: '80', required: true, value: empresa?.nome ?? '' } });
  const erro = elemento('p', { classe: 'detalhe-erro', attrs: { role: 'alert' } });
  const cancelar = elemento('button', { texto: 'Cancelar', attrs: { type: 'button' } });
  const salvar = elemento('button', { classe: 'botao botao-principal', texto: 'Salvar', attrs: { type: 'submit' } });

  const form = elemento('form', {},
    elemento('h2', { texto: empresa ? 'Editar empresa' : 'Cadastrar empresa' }),
    elemento('label', {}, 'Código', codigo,
      elemento('small', { classe: 'dica-campo', texto: empresa ? 'O código não muda depois de cadastrado.' : 'Use o mesmo código do sistema da empresa.' })),
    elemento('label', {}, 'Nome', nome),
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
      const resposta = empresa
        ? await requisitar(`/api/empresas/${empresa.id}`, { method: 'PATCH', body: JSON.stringify({ nome: nome.value }) })
        : await requisitar('/api/empresas', { method: 'POST', body: JSON.stringify({ id: Number(codigo.value), nome: nome.value }) });
      dialog.close();
      toast(resposta.mensagem, { tipo: 'sucesso', detalhe: resposta.empresa.nome });
      await carregarEmpresas(conteudoAtual);
    } catch (falha) {
      erro.textContent = falha.message;
      salvar.disabled = false;
    }
  });

  dialog.showModal();
  (empresa ? nome : codigo).focus();
}

async function mudarAtivo(empresa) {
  const acao = empresa.ativo ? 'Desativar' : 'Reativar';
  if (!confirm(`${acao} a empresa ${empresa.nome}?`)) return;
  try {
    const resposta = await requisitar(`/api/empresas/${empresa.id}`, {
      method: 'PATCH', body: JSON.stringify({ ativo: !empresa.ativo })
    });
    toast(resposta.mensagem, { tipo: 'sucesso', detalhe: empresa.nome });
    await carregarEmpresas(conteudoAtual);
  } catch (erro) {
    toast(`Não foi possível ${acao.toLowerCase()}`, { tipo: 'erro', detalhe: erro.message });
  }
}

// Busca e ordem ficam guardadas enquanto a página estiver aberta.
const estado = { texto: '', situacao: '' };
const ordem = { coluna: '', direcao: 'asc' };
const COLUNAS = [
  { chave: 'id', rotulo: 'Código', valor: (e) => Number(e.id) },
  { chave: 'nome', rotulo: 'Nome' },
  { chave: 'usuarios_ativos', rotulo: 'Usuários ativos', valor: (e) => Number(e.usuarios_ativos) },
  { chave: 'ativo', rotulo: 'Situação', valor: (e) => (e.ativo ? 'Ativa' : 'Inativa') },
  { chave: 'acoes', rotulo: 'Ações', ordenavel: false }
];

export async function carregarEmpresas(conteudo) {
  conteudoAtual = conteudo;
  const { empresas } = await requisitar('/api/empresas');

  const nova = elemento('button', { classe: 'botao botao-principal', texto: '+ Nova empresa', attrs: { type: 'button' } });
  nova.addEventListener('click', () => abrirFormulario());

  const cabecalho = elemento('thead');
  const corpo = elemento('tbody');
  const resultado = elemento('span', { classe: 'kanban-filtro-resultado', attrs: { 'aria-live': 'polite' } });

  function desenhar() {
    cabecalho.replaceChildren(linhaCabecalho(COLUNAS, ordem, desenhar));
    const termo = normalizar(estado.texto.trim());
    const visiveis = ordenar(empresas.filter((empresa) =>
      (!estado.situacao || (estado.situacao === 'ativas') === empresa.ativo) &&
      (!termo || normalizar(empresa.nome).includes(termo) || String(empresa.id).startsWith(termo))
    ), COLUNAS, ordem);
    resultado.textContent = visiveis.length === empresas.length
      ? `${empresas.length} empresas`
      : `${visiveis.length} de ${empresas.length} empresas`;

    corpo.replaceChildren(...visiveis.map((empresa) => {
      const editar = elemento('button', { texto: 'Editar', attrs: { type: 'button' } });
      editar.addEventListener('click', () => abrirFormulario(empresa));
      const ativar = elemento('button', { texto: empresa.ativo ? 'Desativar' : 'Reativar', attrs: { type: 'button' } });
      ativar.addEventListener('click', () => mudarAtivo(empresa));

      return elemento('tr', { classe: empresa.ativo ? '' : 'inativo' },
        elemento('td', { texto: String(empresa.id) }),
        elemento('td', { texto: empresa.nome }),
        elemento('td', { texto: String(empresa.usuarios_ativos) }),
        elemento('td', {}, elemento('span', {
          classe: `selo ${empresa.ativo ? 'selo-concluida' : 'selo-neutro'}`,
          texto: empresa.ativo ? 'Ativa' : 'Inativa'
        })),
        elemento('td', {}, editar, ativar));
    }));
  }

  conteudo.replaceChildren(
    elemento('section', { classe: 'painel-admin' },
      elemento('div', { classe: 'admin-cabecalho' },
        elemento('div', {},
          elemento('h1', { texto: 'Empresas' }),
          elemento('p', { classe: 'admin-dica', texto: 'Filiais e empresas que podem abrir chamados. Uma empresa inativa some do cadastro de usuários.' })),
        nova),
      barraBusca(estado, 'Nome ou código', [['', 'Todas'], ['ativas', 'Ativas'], ['inativas', 'Inativas']], resultado, desenhar),
      elemento('div', { classe: 'admin-tabela-rolagem' },
        elemento('table', { classe: 'admin-tabela admin-tabela-compacta' }, cabecalho, corpo))));

  desenhar();
}
