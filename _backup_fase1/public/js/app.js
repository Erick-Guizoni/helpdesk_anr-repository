const identificacao = document.querySelector('#usuario-identificacao');
const primeiroNome = document.querySelector('#primeiro-nome');
const conteudo = document.querySelector('#conteudo');

async function carregarUsuario() {
  try {
    const resposta = await fetch('/api/me', {
      credentials: 'same-origin'
    });

    if (!resposta.ok) {
      window.location.replace('/login.html');
      return;
    }

    const { usuario } = await resposta.json();

    if (usuario.deve_trocar_senha) {
      window.location.replace('/login.html');
      return;
    }

    identificacao.textContent = usuario.nome;
    primeiroNome.textContent = usuario.nome.split(' ')[0];

    const consulta = document.querySelector('[data-modulo="consulta"]');
    const admin = document.querySelector('[data-modulo="admin"]');

    if (consulta) consulta.hidden = ![1, 2].includes(usuario.perfil_id);
    if (admin) admin.hidden = usuario.perfil_id !== 1;
  } catch (erro) {
    console.error(erro);
    conteudo.textContent = 'Não foi possível conectar ao servidor.';
  }
}

async function buscarMinhasTarefas() {
  const resposta = await fetch('/api/tarefas/minhas', {
    credentials: 'same-origin'
  });

  if (resposta.status === 401 || resposta.status === 403) {
    window.location.replace('/login.html');
    throw new Error('Sessão encerrada ou acesso não autorizado.');
  }

  if (!resposta.ok) {
    throw new Error(`Erro ao buscar tarefas: HTTP ${resposta.status}`);
  }

  const dados = await resposta.json();
  return dados.tarefas;
}

document.querySelector('#sair')?.addEventListener('click', async () => {
  try {
    const resposta = await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin'
    });

    if (!resposta.ok) throw new Error();

    window.location.replace('/login.html');
  } catch {
    alert('Não foi possível sair. Tente novamente.');
  }
});

document.querySelector('#criar-tarefa')?.addEventListener('click', async () => {
  try {
    const { abrirCriarTarefa } = await import('/js/criar-tarefa.js');
    await abrirCriarTarefa();
  } catch (erro) {
    console.error('Erro ao abrir o modal de tarefa:', erro);
    alert('Não foi possível abrir o formulário de criação de tarefa.');
  }
});

document.querySelectorAll('[data-modulo]').forEach((botao) => {
  botao.addEventListener('click', async () => {
    if (botao.hidden) return;

    document.querySelectorAll('[data-modulo]').forEach((item) => {
      item.classList.toggle('ativa', item === botao);
    });

    const modulo = botao.dataset.modulo;
    const nome = botao.textContent.trim();

    conteudo.textContent = 'Carregando...';

    try {
      if (modulo === 'admin') {
        const { carregarAdministracao } = await import('/js/admin.js');
        conteudo.replaceChildren();
        await carregarAdministracao(conteudo);
        return;
      }

      // Aceita variações comuns dos data-modulo do HTML.
      const abaAtribuidas = [
        'kanban',
        'atribuidas',
        'atribuidas-a-mim'
      ].includes(modulo);

      const abaInbox = [
        'inbox',
        'caixa',
        'caixa-entrada',
        'caixa-de-entrada'
      ].includes(modulo);

      if (abaAtribuidas || abaInbox) {
        const tarefas = await buscarMinhasTarefas();

        if (abaAtribuidas) {
          const { carregarKanban } = await import('/js/kanban.js');
          await carregarKanban(conteudo, tarefas);
        } else {
          const { carregarInbox } = await import('/js/inbox.js');
          await carregarInbox(conteudo, tarefas);
        }

        return;
      }

      const painel = document.createElement('section');
      painel.className = 'painel-inicial';

      const titulo = document.createElement('h1');
      titulo.textContent = nome;

      const descricao = document.createElement('p');
      descricao.textContent =
        'Esta área será implementada nas próximas etapas.';

      painel.append(titulo, descricao);
      conteudo.replaceChildren(painel);
    } catch (erro) {
      console.error(erro);
      conteudo.textContent = 'Não foi possível carregar esta área.';
    }
  });
});

carregarUsuario();
