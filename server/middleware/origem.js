// Proteção contra requisições de escrita vindas de outro site (CSRF).
// O cookie já é sameSite 'strict'; esta checagem é uma segunda camada.
// Leituras (GET/HEAD/OPTIONS) passam direto.
const METODOS_SEGUROS = new Set(['GET', 'HEAD', 'OPTIONS']);

function verificarOrigem(req, res, next) {
  if (METODOS_SEGUROS.has(req.method)) return next();

  const origem = req.get('origin');
  const esperado = `${req.protocol}://${req.get('host')}`;

  if (origem && origem !== esperado) {
    return res.status(403).json({ erro: 'Origem da requisição não permitida.' });
  }

  next();
}

module.exports = { verificarOrigem };
