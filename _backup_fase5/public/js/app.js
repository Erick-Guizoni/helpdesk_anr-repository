import { requisitar } from '/js/api.js';
import { elemento, toast } from '/js/ui.js';
import { iniciarEventos, aoAtualizar } from '/js/eventos.js';

const conteudo = document.querySelector('#conteudo');
let usuarioAtual = null;
let moduloAtual = 'home';

async function abrirTarefa(id) {
  const { abrirDetalheTarefa } = await import('/js/detalhe-tarefa.js');
  await abrirDetalheTarefa(id, {
    // Ao fechar, atualiza a lista aberta (status ou leitura podem ter mudado).
    aoFechar: () => {
      if (['home', 'atribuidas', 'caixa', 'urgentes'].includes(moduloAtual)) abrirModulo(moduloAtual);
    }
  });
}

function iniciais(nome) {
  const partes = nome.trim().split(/\s+/);
  const primeira = partes[0]?.[0] ?? '';
  const ultima = partes.length > 1 ? partes.at(-1)[0] : '';
  return (primeira + ultima).toUpperCase();
}

async function carregarUsuario() {
  const { usuario } = await requisitar('/api/me');

  if (usuario.deve_trocar_senha) {
    window.location.replace('/login.html');
    return null;
  }

  document.querySelector('#usuario-identificacao').textContent = usuario.nome;
  document.querySelector('#usuario-setor').textContent = usuario.setor ?? '';
  document.querySelector('#avatar').textContent = iniciais(usuario.nome);

  // Só esconde os botões; quem barra o acesso de verdade é a API.
  const consulta = document.querySelector('[data-modulo="consulta"]');
  const admin = document.querySelector('[data-modulo="admin"]');
  if (consulta) consulta.hidden = ![1, 2].includes(usuario.perfil_id);
  if (admin) admin.hidden = usuario.perfil_id !== 1;

  return usuario;
}

function marcarAba(modulo) {
  document.querySelectorAll('[data-modulo]').forEach((aba) => {
    const ativa = aba.dataset.modulo === modulo;
    aba.classList.toggle('ativa', ativa);
    if (ativa) aba.setAttribute('aria-current', 'page');
    else aba.removeAttribute('aria-current');
  });
}

async function abrirModulo(modulo) {
  moduloAtual = modulo;
  marcarAba(modulo);

  try {
    if (modulo === 'home') {
      const { carregarHome } = await import('/js/home.js');
      await carregarHome(conteudo, usuarioAtual);
      return;
    }

    if (modulo === 'admin') {
      const { carregarAdministracao } = await import('/js/admin.js');
      conteudo.replaceChildren();
      await carregarAdministracao(conteudo);
      return;
    }

    if (modulo === 'atribuidas') {
      const { carregarKanban } = await import('/js/kanban.js');
      await carregarKanban(conteudo);
      return;
    }

    if (modulo === 'reunioes') {
      const { carregarReunioes } = await import('/js/reunioes.js');
      await carregarReunioes(conteudo, usuarioAtual);
      return;
    }

    if (modulo === 'urgentes') {
      const { carregarUrgentes } = await import('/js/urgentes.js');
      await carregarUrgentes(conteudo);
      return;
    }

    if (modulo === 'caixa') {
      const { carregarInbox } = await import('/js/inbox.js');
      await carregarInbox(conteudo);
      return;
    }

    // Abas ainda não implementadas.
    const aba = document.querySelector(`[data-modulo="${modulo}"]`);
    conteudo.replaceChildren(
      elemento('section', { classe: 'painel-inicial' },
        elemento('h1', { texto: aba?.textContent.trim() ?? modulo }),
        elemento('p', { texto: 'Esta área será implementada nas próximas etapas.' })
      )
    );
  } catch (erro) {
    console.error(erro);
    conteudo.replaceChildren(
      elemento('p', { classe: 'vazio', texto: 'Não foi possível carregar esta área.' })
    );
  }
}

// ---------- Eventos de interface ----------
document.querySelector('#sair')?.addEventListener('click', async () => {
  try {
    await requisitar('/api/auth/logout', { method: 'POST' });
    window.location.replace('/login.html');
  } catch {
    toast('Não foi possível sair. Tente novamente.', { tipo: 'erro' });
  }
});

document.querySelector('#criar-tarefa')?.addEventListener('click', async () => {
  try {
    const { abrirCriarTarefa } = await import('/js/criar-tarefa.js');
    await abrirCriarTarefa();
  } catch (erro) {
    console.error('Erro ao abrir o modal de tarefa:', erro);
    toast('Não foi possível abrir o formulário de criação de tarefa.', { tipo: 'erro' });
  }
});

document.querySelectorAll('[data-modulo]').forEach((aba) => {
  aba.addEventListener('click', () => {
    if (!aba.hidden) abrirModulo(aba.dataset.modulo);
  });
});

// O logo volta para a página inicial sem recarregar tudo.
document.querySelector('.marca')?.addEventListener('click', (evento) => {
  evento.preventDefault();
  abrirModulo('home');
});

// Quando chega algo novo, recarrega a lista aberta (se nenhum modal estiver
// aberto, para não tirar a tela de quem está preenchendo um formulário).
aoAtualizar(() => {
  if (!['home', 'atribuidas', 'caixa', 'urgentes', 'reunioes'].includes(moduloAtual)) return;
  if (document.querySelector('dialog[open]')) return;
  abrirModulo(moduloAtual);
});

// ---------- Início ----------
(async () => {
  try {
    usuarioAtual = await carregarUsuario();
    if (!usuarioAtual) return;
    iniciarEventos({ abrirTarefa });
    await abrirModulo('home');
  } catch (erro) {
    console.error(erro);
    conteudo.replaceChildren(
      elemento('p', { classe: 'vazio', texto: 'Não foi possível conectar ao servidor.' })
    );
  }
})();
