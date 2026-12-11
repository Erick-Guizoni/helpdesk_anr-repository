// Função única para chamar a API. Use em todos os módulos:
//   import { requisitar } from '/js/api.js';
//   const dados = await requisitar('/api/tarefas/minhas');
//   await requisitar('/api/tarefas', { method: 'POST', body: JSON.stringify(corpo) });

// Conta com que esta aba foi aberta (definida pelo app.js depois do /api/me).
// O navegador tem um cookie só: se outra conta entrar em outra aba, esta aba
// passaria a agir em nome dela. Cada requisição manda o usuário da aba e
// confere o da resposta; se não bater, a aba recarrega com a conta certa.
let usuarioDaAba = null;
let avisandoTroca = false;

export function definirUsuarioDaAba(id) {
  usuarioDaAba = id ? String(id) : null;
}

export function usuarioDestaAba() {
  return usuarioDaAba;
}

export function contaTrocada(mensagem) {
  if (avisandoTroca) return;
  avisandoTroca = true;
  const dialog = document.createElement('dialog');
  dialog.className = 'modal-pequeno modal-atencao modal-conta-trocada';
  const form = document.createElement('form');
  form.method = 'dialog';
  const titulo = document.createElement('h2');
  titulo.textContent = 'Outra conta entrou neste navegador';
  const texto = document.createElement('p');
  texto.textContent = mensagem ||
    'Alguém entrou com outra conta em outra aba deste navegador. Esta tela vai ' +
    'recarregar com a conta atual, para nada ser gravado em nome da pessoa errada. ' +
    'Para usar duas contas ao mesmo tempo, use uma janela anônima ou outro perfil do navegador.';
  const ok = document.createElement('button');
  ok.className = 'botao-acao';
  ok.type = 'submit';
  ok.textContent = 'Recarregar';
  const acoes = document.createElement('div');
  acoes.className = 'modal-acoes';
  acoes.append(ok);
  form.append(titulo, texto, acoes);
  dialog.append(form);
  document.body.append(dialog);
  dialog.addEventListener('close', () => window.location.reload());
  try { dialog.showModal(); } catch { window.location.reload(); }
}

export async function requisitar(url, opcoes = {}) {
  const resposta = await fetch(url, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...opcoes,
    headers: {
      ...(opcoes.body ? { 'Content-Type': 'application/json' } : {}),
      ...(usuarioDaAba ? { 'X-Helpdesk-Usuario': usuarioDaAba } : {}),
      ...(opcoes.headers || {})
    }
  });

  // Nem toda resposta de erro tem corpo JSON (ex.: queda do servidor).
  const dados = await resposta.json().catch(() => ({}));

  // Sessão expirada ou senha que precisa ser trocada: volta ao login.
  if (resposta.status === 401 ||
      (resposta.status === 403 && dados.codigo === 'TROCA_SENHA_OBRIGATORIA')) {
    window.location.replace('/login');
    throw new Error(dados.erro || 'Sessão encerrada.');
  }

  // A sessão deste navegador agora é de outra pessoa.
  const daResposta = resposta.headers.get('X-Helpdesk-Usuario');
  if ((usuarioDaAba && daResposta && daResposta !== usuarioDaAba) ||
      (resposta.status === 409 && dados.codigo === 'CONTA_TROCADA')) {
    contaTrocada();
    throw new Error(dados.erro || 'Outra conta entrou neste navegador.');
  }

  // Sistema entrou em manutenção: mostra o robô ferreiro por cima de tudo.
  if (resposta.status === 503 && dados.codigo === 'MANUTENCAO') {
    import('/js/manutencao.js').then((m) => m.mostrarManutencao(dados.manutencao)).catch(() => {});
    throw new Error(dados.erro || 'Sistema em manutenção.');
  }

  if (!resposta.ok) {
    throw new Error(dados.erro || 'Não foi possível concluir a operação.');
  }

  return dados;
}
