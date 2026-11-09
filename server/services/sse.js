// Avisos em tempo real por Server-Sent Events (SSE).
// Cada aba aberta do navegador mantém uma conexão em GET /api/eventos.
// O servidor guarda as conexões por usuário e envia eventos para quem precisa.

const conexoes = new Map(); // usuarioId -> Set<res>

// Proxies e o próprio Windows derrubam conexões paradas; um comentário
// a cada 25 s mantém a conexão viva.
const INTERVALO_PING = 25_000;

function conectar(req, res) {
  const usuarioId = req.usuarioAtual.id;

  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive'
  });
  res.flushHeaders();

  // Em caso de queda, o navegador tenta reconectar após 5 s.
  res.write('retry: 5000\n\n');

  if (!conexoes.has(usuarioId)) conexoes.set(usuarioId, new Set());
  conexoes.get(usuarioId).add(res);

  const ping = setInterval(() => res.write(': ping\n\n'), INTERVALO_PING);

  req.on('close', () => {
    clearInterval(ping);
    const doUsuario = conexoes.get(usuarioId);
    if (!doUsuario) return;
    doUsuario.delete(res);
    if (!doUsuario.size) conexoes.delete(usuarioId);
  });
}

// enviar([3, 4], 'tarefa-nova', { tarefa_id: 10, titulo: '...' })
// Usuários sem conexão aberta são ignorados: ao abrir o app, as telas
// já buscam o estado atual no banco.
function enviar(usuarioIds, evento, dados = {}) {
  const mensagem = `event: ${evento}\ndata: ${JSON.stringify(dados)}\n\n`;

  for (const id of new Set(usuarioIds)) {
    for (const res of conexoes.get(Number(id)) ?? []) {
      res.write(mensagem);
    }
  }
}

function usuariosConectados() {
  return [...conexoes.keys()];
}

module.exports = { conectar, enviar, usuariosConectados };
