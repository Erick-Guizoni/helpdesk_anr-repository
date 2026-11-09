// Função única para chamar a API. Use em todos os módulos:
//   import { requisitar } from '/js/api.js';
//   const dados = await requisitar('/api/tarefas/minhas');
//   await requisitar('/api/tarefas', { method: 'POST', body: JSON.stringify(corpo) });

export async function requisitar(url, opcoes = {}) {
  const resposta = await fetch(url, {
    credentials: 'same-origin',
    ...opcoes,
    headers: {
      ...(opcoes.body ? { 'Content-Type': 'application/json' } : {}),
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

  if (!resposta.ok) {
    throw new Error(dados.erro || 'Não foi possível concluir a operação.');
  }

  return dados;
}
