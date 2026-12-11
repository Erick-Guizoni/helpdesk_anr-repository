// Tema visual: "glass" (escuro, padrão) ou "glass-claro" (GlassWhite).
// Os dois usam o visual com vidro e desfoque (tema-glass.css); o claro
// acrescenta tema-claro.css. Roda no <head>, antes de desenhar a página,
// para não piscar. O botão do topo alterna e fica salvo no navegador.
(function () {
  var chave = 'helpdesk-tema';
  var tema = 'glass';
  try { tema = localStorage.getItem(chave) || 'glass'; } catch (e) { /* sem storage */ }
  // "classico" (visual antigo, removido) volta para o escuro.
  if (tema !== 'glass-claro') tema = 'glass';

  var raiz = document.documentElement;
  raiz.classList.add('tema-glass');
  raiz.classList.toggle('tema-claro', tema === 'glass-claro');

  var SOL = '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/>';
  var LUA = '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/>';

  document.addEventListener('DOMContentLoaded', function () {
    var botao = document.getElementById('alternar-tema');
    if (!botao) return;
    var rotulo = botao.querySelector('span');
    var icone = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icone.setAttribute('viewBox', '0 0 24 24');
    icone.setAttribute('class', 'icone icone-tema');
    icone.setAttribute('aria-hidden', 'true');
    botao.insertBefore(icone, rotulo);

    function atualizar() {
      var claro = raiz.classList.contains('tema-claro');
      icone.innerHTML = claro ? LUA : SOL;
      rotulo.textContent = claro ? 'Tema escuro' : 'Tema claro';
      botao.title = claro ? 'Trocar para o tema escuro' : 'Trocar para o tema claro';
    }
    botao.addEventListener('click', function () {
      var claro = raiz.classList.toggle('tema-claro');
      try { localStorage.setItem(chave, claro ? 'glass-claro' : 'glass'); } catch (e) { /* sem storage */ }
      atualizar();
    });
    atualizar();
  });
})();
