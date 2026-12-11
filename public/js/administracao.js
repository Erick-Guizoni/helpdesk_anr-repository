// Tela 12 — Administração: Usuários, Empresas, Setores, Perfis e Auditoria.
// Cada subaba é um módulo próprio.

import { elemento } from '/js/ui.js';

const SUBABAS = [
  ['usuarios', 'Usuários', async (area) => (await import('/js/admin.js')).carregarAdministracao(area)],
  ['empresas', 'Empresas', async (area) => (await import('/js/empresas.js')).carregarEmpresas(area)],
  ['setores', 'Setores', async (area) => (await import('/js/setores.js')).carregarSetores(area)],
  ['perfis', 'Perfis', async (area) => (await import('/js/perfis.js')).carregarPerfis(area)],
  ['auditoria', 'Auditoria', async (area) => (await import('/js/auditoria.js')).carregarAuditoria(area)]
];

let subabaAtual = 'usuarios';

export async function carregarAdministracaoCompleta(conteudo) {
  const area = elemento('div', { classe: 'admin-area' });

  const barra = elemento('nav', { classe: 'segmentado admin-subabas', attrs: { 'aria-label': 'Administração' } },
    ...SUBABAS.map(([id, rotulo]) => {
      const botao = elemento('button', {
        texto: rotulo,
        classe: id === subabaAtual ? 'ativo' : '',
        attrs: { type: 'button', 'aria-current': id === subabaAtual ? 'page' : null }
      });
      botao.addEventListener('click', () => abrir(id));
      botao.dataset.subaba = id;
      return botao;
    }));

  async function abrir(id) {
    subabaAtual = id;
    barra.querySelectorAll('button').forEach((b) => {
      const ativo = b.dataset.subaba === id;
      b.classList.toggle('ativo', ativo);
      if (ativo) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    area.replaceChildren(elemento('p', { classe: 'vazio', texto: 'Carregando…' }));
    try {
      await SUBABAS.find(([chave]) => chave === id)[2](area);
    } catch (erro) {
      console.error(erro);
      area.replaceChildren(elemento('p', { classe: 'vazio', texto: 'Não foi possível carregar esta área.' }));
    }
  }

  conteudo.replaceChildren(barra, area);
  await abrir(subabaAtual);
}
