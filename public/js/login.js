const formLogin = document.querySelector('#form-login');
const formTroca = document.querySelector('#form-trocar-senha');
const mensagem = document.querySelector('#mensagem');

// Botão "Mostrar" / "Ocultar" ao lado do campo de senha.
document.querySelectorAll('.mostrar-senha').forEach((botao) => {
  botao.addEventListener('click', () => {
    const campo = document.getElementById(botao.dataset.alvo);
    const visivel = campo.type === 'text';
    campo.type = visivel ? 'password' : 'text';
    botao.textContent = visivel ? 'Mostrar' : 'Ocultar';
    botao.setAttribute('aria-pressed', String(!visivel));
    campo.focus();
  });
});

async function requisicao(url, opcoes = {}) {
  const resposta = await fetch(url, {
    credentials: 'same-origin',
    ...opcoes,
    headers: {
      'Content-Type': 'application/json',
      ...(opcoes.headers || {})
    }
  });

  const dados = await resposta.json();

  if (!resposta.ok) {
    throw new Error(dados.erro || 'Não foi possível concluir a operação.');
  }

  return dados;
}

function mostrarTroca() {
  formLogin.hidden = true;
  formTroca.hidden = false;
  mensagem.textContent = '';
  document.querySelector('#senha-atual').focus();
}

function abrirApp() {
  window.location.assign('/');
}

formLogin.addEventListener('submit', async (evento) => {
  evento.preventDefault();
  mensagem.textContent = '';

  const botao = formLogin.querySelector('button');
  botao.disabled = true;

  try {
    const dados = await requisicao('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        usuario: document.querySelector('#usuario').value,
        senha: document.querySelector('#senha').value
      })
    });

    document.querySelector('#senha').value = '';

    // Avisa as outras abas deste navegador: se estiverem com outra conta,
    // elas recarregam (o cookie agora é desta conta).
    if ('BroadcastChannel' in window) {
      const canal = new BroadcastChannel('helpdesk-sessao');
      canal.postMessage({ tipo: 'login', usuarioId: dados.usuario.id });
      canal.close();
    }

    if (dados.usuario.deve_trocar_senha) {
      mostrarTroca();
    } else {
      abrirApp();
    }
  } catch (erro) {
    mensagem.textContent = erro.message;
  } finally {
    botao.disabled = false;
  }
});

formTroca.addEventListener('submit', async (evento) => {
  evento.preventDefault();
  mensagem.textContent = '';

  const novaSenha = document.querySelector('#nova-senha').value;
  const confirmacao = document.querySelector('#confirmar-senha').value;

  if (novaSenha !== confirmacao) {
    mensagem.textContent = 'A confirmação não corresponde à nova senha.';
    return;
  }

  const botao = formTroca.querySelector('button');
  botao.disabled = true;

  try {
    await requisicao('/api/auth/trocar-senha', {
      method: 'POST',
      body: JSON.stringify({
        senhaAtual: document.querySelector('#senha-atual').value,
        novaSenha
      })
    });

    formTroca.reset();
    abrirApp();
  } catch (erro) {
    mensagem.textContent = erro.message;
  } finally {
    botao.disabled = false;
  }
});

// Se já existir uma sessão, decide qual tela mostrar.
(async () => {
  try {
    const dados = await requisicao('/api/me');
    if (dados.usuario.deve_trocar_senha) {
      mostrarTroca();
    } else {
      abrirApp();
    }
  } catch {
    // Sem sessão: permanece na tela de login.
  }
})();
