import { requisitar as apiAdmin } from '/js/api.js';

let catalogos = null;
let usuarios = [];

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

  for (const usuario of usuarios) {
    const linha = document.createElement('tr');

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

      <button id="admin-assuntos" type="button">
  Configurar responsáveis por assunto
</button>

      <p id="admin-mensagem" role="status" aria-live="polite"></p>

      <div class="admin-tabela-rolagem">
        <table class="admin-tabela">
          <thead>
            <tr>
              <th>Nome</th>
              <th>Usuário</th>
              <th>Setor</th>
              <th>Perfil</th>
              <th>Empresa</th>
              <th>Situação</th>
              <th>Ações</th>
            </tr>
          </thead>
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

  document.querySelector('#admin-assuntos').addEventListener('click', async () => {
  try {
    const { carregarResponsaveisAssuntos } =
      await import('/js/assunto-responsaveis.js');

    await carregarResponsaveisAssuntos(conteudo);
  } catch (erro) {
    conteudo.textContent = 'Não foi possível abrir a configuração de assuntos.';
    console.error(erro);
  }
});

  try {
    const dados = await apiAdmin('/api/usuarios/catalogos');
    catalogos = dados;

    const form = document.querySelector('#admin-form');
    preencherSelect(form.elements.setor_id, catalogos.setores);
    preencherSelect(form.elements.perfil_id, catalogos.perfis);
    preencherSelect(form.elements.empresa_id, catalogos.empresas);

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
