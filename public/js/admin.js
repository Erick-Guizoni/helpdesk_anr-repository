import { requisitar as apiAdmin } from '/js/api.js';
import { elemento as el } from '/js/ui.js';
import { linhaCabecalho, ordenar, normalizar } from '/js/tabela-ordenavel.js';

let catalogos = null;
let usuarios = [];

// Filtros e ordem ficam guardados enquanto a página estiver aberta.
const filtros = { texto: '', setor_id: '', perfil_id: '', empresa_id: '', situacao: '' };
const ordem = { coluna: '', direcao: 'asc' };

const COLUNAS = [
  { chave: 'nome', rotulo: 'Nome' },
  { chave: 'usuario', rotulo: 'Usuário' },
  { chave: 'setor', rotulo: 'Setor' },
  { chave: 'perfil', rotulo: 'Perfil' },
  { chave: 'empresa', rotulo: 'Empresa' },
  { chave: 'ativo', rotulo: 'Situação', valor: (u) => (u.ativo ? 'Ativo' : 'Inativo') },
  { chave: 'acoes', rotulo: 'Ações', ordenavel: false }
];

function passaNosFiltros(usuario) {
  if (filtros.setor_id && String(usuario.setor_id) !== filtros.setor_id) return false;
  if (filtros.perfil_id && String(usuario.perfil_id) !== filtros.perfil_id) return false;
  if (filtros.empresa_id && String(usuario.empresa_id) !== filtros.empresa_id) return false;
  if (filtros.situacao === 'ativos' && !usuario.ativo) return false;
  if (filtros.situacao === 'inativos' && usuario.ativo) return false;
  const termo = normalizar(filtros.texto.trim());
  if (termo) {
    return [usuario.nome, usuario.usuario, usuario.email]
      .some((campo) => normalizar(campo).includes(termo));
  }
  return true;
}

function montarFiltros() {
  const selectDe = (nome, rotulo, itens, todos) => {
    const select = el('select', { attrs: { name: nome, 'aria-label': rotulo } },
      el('option', { texto: todos, attrs: { value: '' } }),
      ...itens.map((item) => el('option', { texto: item.nome, attrs: { value: String(item.id) } })));
    select.value = filtros[nome];
    return el('label', { classe: 'filtro' }, el('span', { texto: rotulo }), select);
  };

  const busca = el('input', {
    attrs: { type: 'search', name: 'texto', value: filtros.texto, placeholder: 'Nome, usuário ou e-mail', autocomplete: 'off' }
  });
  const situacao = el('select', { attrs: { name: 'situacao', 'aria-label': 'Situação' } },
    el('option', { texto: 'Todos', attrs: { value: '' } }),
    el('option', { texto: 'Ativos', attrs: { value: 'ativos' } }),
    el('option', { texto: 'Inativos', attrs: { value: 'inativos' } }));
  situacao.value = filtros.situacao;
  const limpar = el('button', { classe: 'botao-secundario', texto: 'Limpar filtros', attrs: { type: 'button' } });
  const resultado = el('span', { classe: 'kanban-filtro-resultado', attrs: { id: 'admin-resultado', 'aria-live': 'polite' } });

  const form = el('form', { classe: 'consulta-filtros kanban-filtros', attrs: { role: 'search', 'aria-label': 'Filtrar usuários' } },
    el('label', { classe: 'filtro filtro-texto' }, el('span', { texto: 'Buscar' }), busca),
    selectDe('setor_id', 'Setor', catalogos.setores, 'Todos'),
    selectDe('perfil_id', 'Perfil', catalogos.perfis, 'Todos'),
    selectDe('empresa_id', 'Empresa', catalogos.empresas, 'Todas'),
    el('label', { classe: 'filtro' }, el('span', { texto: 'Situação' }), situacao),
    el('div', { classe: 'filtro-acoes' }, limpar, resultado));

  const aplicar = () => {
    for (const [chave, valor] of new FormData(form)) filtros[chave] = String(valor);
    desenharUsuarios();
  };
  form.addEventListener('submit', (evento) => evento.preventDefault());
  form.addEventListener('change', aplicar);
  busca.addEventListener('input', aplicar);
  limpar.addEventListener('click', () => {
    form.querySelectorAll('input, select').forEach((campo) => { campo.value = ''; });
    aplicar();
    busca.focus();
  });

  document.querySelector('#admin-filtros').replaceChildren(form);
}

function elemento(tag, texto, classe) {
  const item = document.createElement(tag);
  if (texto !== undefined) item.textContent = texto;
  if (classe) item.className = classe;
  return item;
}

function preencherSelect(select, itens) {
  select.replaceChildren();
  select.append(new Option('Selecione...', ''));

  for (const item of itens) {
    select.append(new Option(item.nome, item.id));
  }
}

// A senha temporária só vem na resposta de criação ou redefinição.
// Fica na tela até a próxima ação para o admin anotar e repassar.
function textoComSenha(resposta) {
  return resposta.senha_temporaria
    ? `${resposta.mensagem} Senha temporária: ${resposta.senha_temporaria}`
    : resposta.mensagem;
}

function mostrarMensagem(texto, erro = false) {
  const aviso = document.querySelector('#admin-mensagem');
  aviso.textContent = texto;
  aviso.classList.toggle('erro', erro);
}

function desenharUsuarios() {
  const corpo = document.querySelector('#admin-corpo');
  corpo.replaceChildren();

  document.querySelector('#admin-cabecalho-tabela')
    .replaceChildren(linhaCabecalho(COLUNAS, ordem, desenharUsuarios));

  const visiveis = ordenar(usuarios.filter(passaNosFiltros), COLUNAS, ordem);
  const resultado = document.querySelector('#admin-resultado');
  if (resultado) {
    resultado.textContent = visiveis.length === usuarios.length
      ? `${usuarios.length} usuários`
      : `${visiveis.length} de ${usuarios.length} usuários`;
  }

  if (!visiveis.length) {
    const vazio = elemento('td', 'Nenhum usuário com esses filtros.', 'vazio-inline');
    vazio.colSpan = COLUNAS.length;
    const linha = document.createElement('tr');
    linha.append(vazio);
    corpo.append(linha);
  }

  for (const usuario of visiveis) {
    const linha = document.createElement('tr');
    if (!usuario.ativo) linha.className = 'inativo';

    for (const valor of [
      usuario.nome,
      usuario.usuario,
      usuario.setor,
      usuario.perfil,
      usuario.empresa,
      usuario.ativo ? 'Ativo' : 'Inativo'
    ]) {
      linha.append(elemento('td', String(valor ?? '—')));
    }

    const acoes = document.createElement('td');

    const editar = elemento('button', 'Editar');
    editar.type = 'button';
    editar.addEventListener('click', () => abrirFormulario(usuario));

    const ativar = elemento(
      'button', usuario.ativo ? 'Desativar' : 'Ativar'
    );
    ativar.type = 'button';
    ativar.addEventListener('click', () => mudarAtivo(usuario));

    const resetar = elemento('button', 'Resetar senha');
    resetar.type = 'button';
    resetar.addEventListener('click', () => resetarSenha(usuario));

    acoes.append(editar, ativar, resetar);
    linha.append(acoes);
    corpo.append(linha);
  }
}

async function atualizarLista() {
  const dados = await apiAdmin('/api/usuarios');
  usuarios = dados.usuarios;
  desenharUsuarios();
}

function abrirFormulario(usuario = null) {
  const form = document.querySelector('#admin-form');
  form.reset();
  form.dataset.id = usuario?.id || '';
  document.querySelector('#admin-form-titulo').textContent =
    usuario ? 'Editar usuário' : 'Cadastrar usuário';

  if (usuario) {
    for (const campo of [
      'usuario', 'nome', 'email', 'setor_id', 'perfil_id', 'empresa_id'
    ]) {
      form.elements[campo].value = usuario[campo] ?? '';
    }
  }

  document.querySelector('#admin-dialog').showModal();
  form.elements.nome.focus();
}

async function mudarAtivo(usuario) {
  const acao = usuario.ativo ? 'desativar' : 'ativar';

  if (!confirm(`Deseja ${acao} ${usuario.nome}?`)) return;

  try {
    const dados = await apiAdmin(`/api/usuarios/${usuario.id}/ativo`, {
      method: 'PATCH',
      body: JSON.stringify({ ativo: !usuario.ativo })
    });
    await atualizarLista();
    mostrarMensagem(dados.mensagem);
  } catch (erro) {
    mostrarMensagem(erro.message, true);
  }
}

async function resetarSenha(usuario) {
  if (!confirm(`Redefinir a senha de ${usuario.nome}?`)) return;

  try {
    const dados = await apiAdmin(
      `/api/usuarios/${usuario.id}/resetar-senha`,
      { method: 'POST' }
    );
    mostrarMensagem(textoComSenha(dados));
  } catch (erro) {
    mostrarMensagem(erro.message, true);
  }
}

export async function carregarAdministracao(conteudo) {
  // A verificação real da permissão está nas rotas da API.
  conteudo.innerHTML = `
    <section class="painel-admin">
      <div class="admin-cabecalho">
        <div>
          <p class="sobrelinha">ADMINISTRAÇÃO</p>
          <h1>Usuários</h1>
        </div>
        <button id="admin-novo" class="botao botao-principal" type="button">
          + Novo usuário
        </button>
      </div>


      <div id="admin-filtros"></div>

      <p id="admin-mensagem" role="status" aria-live="polite"></p>

      <div class="admin-tabela-rolagem">
        <table class="admin-tabela">
          <thead id="admin-cabecalho-tabela"></thead>
          <tbody id="admin-corpo"></tbody>
        </table>
      </div>
    </section>

    <dialog id="admin-dialog" class="admin-dialog">
      <form id="admin-form">
        <h2 id="admin-form-titulo">Cadastrar usuário</h2>

        <label>Nome
          <input name="nome" maxlength="150" required>
        </label>

        <label>Usuário para login
          <input name="usuario" maxlength="60"
                 pattern="[a-z0-9._-]+" required>
        </label>

        <label>E-mail
          <input name="email" type="email" maxlength="254">
        </label>

        <label>Setor
          <select name="setor_id" required></select>
        </label>

        <label>Perfil
          <select name="perfil_id" required></select>
        </label>

        <label>Empresa
          <select name="empresa_id" required></select>
        </label>

        <div class="admin-form-acoes">
          <button id="admin-cancelar" type="button">Cancelar</button>
          <button class="botao botao-principal" type="submit">Salvar</button>
        </div>
      </form>
    </dialog>
  `;



  try {
    const dados = await apiAdmin('/api/usuarios/catalogos');
    catalogos = dados;

    const form = document.querySelector('#admin-form');
    preencherSelect(form.elements.setor_id, catalogos.setores);
    preencherSelect(form.elements.perfil_id, catalogos.perfis);
    preencherSelect(form.elements.empresa_id, catalogos.empresas);
    montarFiltros();

    document.querySelector('#admin-novo').addEventListener(
      'click', () => abrirFormulario()
    );

    document.querySelector('#admin-cancelar').addEventListener(
      'click',
      () => document.querySelector('#admin-dialog').close()
    );

    form.addEventListener('submit', async (evento) => {
      evento.preventDefault();

      const id = form.dataset.id;
      const botao = form.querySelector('[type="submit"]');
      botao.disabled = true;

      const dadosUsuario = Object.fromEntries(new FormData(form));
      dadosUsuario.usuario = dadosUsuario.usuario.trim().toLowerCase();
      dadosUsuario.nome = dadosUsuario.nome.trim();

      try {
        const resposta = await apiAdmin(
          id ? `/api/usuarios/${id}` : '/api/usuarios',
          {
            method: id ? 'PATCH' : 'POST',
            body: JSON.stringify(dadosUsuario)
          }
        );

        document.querySelector('#admin-dialog').close();
        await atualizarLista();
        mostrarMensagem(textoComSenha(resposta));
      } catch (erro) {
        // Mantém o modal aberto para o usuário corrigir os dados.
        alert(erro.message);
      } finally {
        botao.disabled = false;
      }
    });

    await atualizarLista();
  } catch (erro) {
    mostrarMensagem(erro.message, true);
  }
}
