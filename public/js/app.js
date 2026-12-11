import { requisitar, definirUsuarioDaAba, contaTrocada } from '/js/api.js';
import { elemento, toast, observarSom, liberarSom, tocarAlerta } from '/js/ui.js';
import { iniciarEventos, aoAtualizar, avisarPendentes, atualizarContadores } from '/js/eventos.js';
import { iniciarSino, atualizarSino } from '/js/notificacoes.js';
import { iniciarRoboUrgente, atualizarUrgentesDoRobo } from '/js/robo-urgente.js';
import { iniciarFimExpediente } from '/js/fim-expediente.js';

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

// Avisos entre abas do mesmo navegador: login com outra conta ou saída.
const canalSessao = 'BroadcastChannel' in window ? new BroadcastChannel('helpdesk-sessao') : null;
canalSessao?.addEventListener('message', ({ data }) => {
  if (!usuarioAtual || !data) return;
  if (data.tipo === 'logout') window.location.replace('/login');
  if (data.tipo === 'login' && String(data.usuarioId) !== String(usuarioAtual.id)) contaTrocada();
});

async function carregarUsuario() {
  const { usuario } = await requisitar('/api/me');
  definirUsuarioDaAba(usuario.id);

  if (usuario.deve_trocar_senha) {
    window.location.replace('/login');
    return null;
  }

  document.querySelector('#usuario-identificacao').textContent = usuario.nome;
  document.querySelector('#usuario-setor').textContent = usuario.setor ?? '';
  document.querySelector('#avatar').textContent = iniciais(usuario.nome);

  // Só esconde os botões; quem barra o acesso de verdade é a API.
  const consulta = document.querySelector('[data-modulo="consulta"]');
  const admin = document.querySelector('[data-modulo="admin"]');
  // Consulta: administrador, gestor e perfis que enxergam todos os setores.
  if (consulta) consulta.hidden = !([1, 2].includes(usuario.perfil_id) || usuario.ve_todos_setores);
  if (admin) admin.hidden = usuario.perfil_id !== 1;
  // Manutenções: só administradores.
  const manutencoes = document.querySelector('[data-modulo="manutencoes"]');
  if (manutencoes) manutencoes.hidden = usuario.perfil_id !== 1;
  // Gerenciar modelos: administrador e perfis que enxergam todos os setores (GESTORES GERAL).
  const modelos = document.querySelector('[data-modulo="modelos"]');
  if (modelos) modelos.hidden = !(usuario.perfil_id === 1 || usuario.ve_todos_setores);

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
      const { carregarAdministracaoCompleta } = await import('/js/administracao.js');
      await carregarAdministracaoCompleta(conteudo);
      return;
    }

    if (modulo === 'treinamentos') {
      const { carregarTreinamentos } = await import('/js/treinamentos.js');
      await carregarTreinamentos(conteudo);
      return;
    }

    if (modulo === 'manutencoes') {
      const { carregarManutencoes } = await import('/js/manutencoes.js');
      await carregarManutencoes(conteudo);
      return;
    }

    if (modulo === 'modelos') {
      const { carregarModelos } = await import('/js/modelos.js');
      await carregarModelos(conteudo);
      return;
    }

    if (modulo === 'consulta') {
      const { carregarConsulta } = await import('/js/consulta.js');
      await carregarConsulta(conteudo);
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
// Botão "Ativar som": só aparece enquanto o navegador bloqueia o áudio.
const botaoSom = document.querySelector('#ativar-som');
observarSom((liberado) => { if (botaoSom) botaoSom.hidden = liberado; });
botaoSom?.addEventListener('click', () => {
  liberarSom();
  // Um "plim" para a pessoa confirmar que está ouvindo.
  setTimeout(() => tocarAlerta('aviso'), 150);
});

// Fechou o detalhe de uma tarefa: atualiza o sino (pode ter chegado algo novo).
document.addEventListener('close', (evento) => {
  if (evento.target?.id === 'modal-detalhe-tarefa') atualizarSino();
}, true);

document.querySelector('#sair')?.addEventListener('click', async () => {
  try {
    await requisitar('/api/auth/logout', { method: 'POST' });
    canalSessao?.postMessage({ tipo: 'logout' });
    window.location.replace('/login');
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

// Botão "Atualizar": recarrega a tela aberta, os contadores e o sino.
const botaoAtualizar = document.querySelector('#atualizar-tela');
botaoAtualizar?.addEventListener('click', async () => {
  if (botaoAtualizar.classList.contains('girando')) return;
  botaoAtualizar.classList.add('girando');
  try {
    await Promise.all([abrirModulo(moduloAtual), atualizarContadores(), atualizarSino()]);
    atualizarUrgentesDoRobo();
  } finally {
    setTimeout(() => botaoAtualizar.classList.remove('girando'), 400);
  }
});

// O logo volta para a página inicial sem recarregar tudo.
document.querySelector('.marca')?.addEventListener('click', (evento) => {
  evento.preventDefault();
  abrirModulo('home');
});

// Quando chega algo novo, recarrega a lista aberta (se nenhum modal estiver
// aberto, para não tirar a tela de quem está preenchendo um formulário).
aoAtualizar(() => {
  atualizarUrgentesDoRobo();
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
    // Manutenção em andamento: mostra o robô ferreiro e não carrega o resto
    // (o administrador pode entrar mesmo assim). Também mostra o aviso de
    // manutenção programada no topo.
    const { iniciarManutencao } = await import('/js/manutencao.js');
    if (await iniciarManutencao(usuarioAtual)) return;
    const pendentes = await iniciarSino({ abrirTarefa });
    iniciarRoboUrgente({ abrirTarefa });
    await abrirModulo('home');
    avisarPendentes(pendentes);
    iniciarFimExpediente({ abrirAtribuidas: () => abrirModulo('atribuidas') });
  } catch (erro) {
    console.error(erro);
    conteudo.replaceChildren(
      elemento('p', { classe: 'vazio', texto: 'Não foi possível conectar ao servidor.' })
    );
  }
})();
