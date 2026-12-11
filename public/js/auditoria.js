// Administração > Auditoria: quem fez o quê nas telas de administração,
// logins e tentativas de login que falharam. Só leitura; a busca é feita no
// servidor (GET /api/auditoria) e a lista carrega de 100 em 100.

import { requisitar } from '/js/api.js';
import { elemento } from '/js/ui.js';

const ROTULOS = {
  nome: 'Nome', usuario: 'Usuário', email: 'E-mail', setor_id: 'Setor', perfil_id: 'Perfil',
  empresa_id: 'Empresa', perfis_extras: 'Perfis adicionais', ativo: 'Ativo', titulo: 'Título',
  descricao: 'Descrição', inicio_em: 'Início', fim_em: 'Fim', motivo: 'Motivo',
  ve_todos_setores: 'Vê todos os setores', cnpj: 'CNPJ', categoria: 'Categoria'
};

function valorTexto(valor) {
  if (valor === true) return 'sim';
  if (valor === false) return 'não';
  if (valor === null || valor === undefined || valor === '') return '—';
  if (Array.isArray(valor)) return valor.length ? valor.map(valorTexto).join(', ') : '—';
  if (typeof valor === 'object') return JSON.stringify(valor);
  return String(valor);
}

function textoDetalhe(detalhe) {
  if (!detalhe || typeof detalhe !== 'object') return '';
  return Object.entries(detalhe)
    .filter(([chave]) => !/_iso$/.test(chave))
    .map(([chave, valor]) => `${ROTULOS[chave] ?? chave}: ${valorTexto(valor)}`)
    .join(' · ');
}

function dataHora(iso) {
  return new Date(iso).toLocaleString('pt-BR', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
  });
}

export async function carregarAuditoria(conteudo) {
  const estado = { dias: '30', texto: '' };
  let registros = [];
  let temMais = false;
  let pedido = 0;

  const corpo = elemento('tbody');
  const resultado = elemento('span', { classe: 'kanban-filtro-resultado', attrs: { 'aria-live': 'polite' } });
  const mais = elemento('button', { classe: 'botao', texto: 'Carregar mais', attrs: { type: 'button', hidden: true } });

  const busca = elemento('input', {
    attrs: { type: 'search', placeholder: 'Pessoa, ação, alvo ou IP', autocomplete: 'off', 'aria-label': 'Buscar' }
  });
  const periodo = elemento('select', { attrs: { 'aria-label': 'Período' } },
    ...[['1', 'Hoje (24 h)'], ['7', '7 dias'], ['30', '30 dias'], ['90', '90 dias'], ['365', '1 ano'], ['', 'Tudo']]
      .map(([valor, rotulo]) => elemento('option', { texto: rotulo, attrs: { value: valor } })));
  periodo.value = estado.dias;

  function desenhar() {
    resultado.textContent = registros.length
      ? `${registros.length}${temMais ? '+' : ''} registros`
      : 'Nenhum registro';
    mais.hidden = !temMais;
    corpo.replaceChildren(...registros.map((r) => {
      const detalhe = textoDetalhe(r.detalhe);
      const falha = r.acao === 'Falha de login';
      return elemento('tr', {},
        elemento('td', { classe: 'auditoria-quando', texto: dataHora(r.criado_em) }),
        elemento('td', { texto: r.usuario_nome ?? '—' }),
        elemento('td', {}, falha
          ? elemento('span', { classe: 'selo selo-atrasada', texto: r.acao })
          : r.acao),
        elemento('td', { texto: r.alvo_nome ?? (r.alvo_id ? `#${r.alvo_id}` : '—') }),
        elemento('td', { classe: 'auditoria-detalhe', texto: detalhe || '—', attrs: detalhe ? { title: detalhe } : {} }),
        elemento('td', { classe: 'auditoria-ip', texto: r.ip ?? '—' }));
    }));
  }

  async function buscar(continuar = false) {
    const meu = ++pedido;
    const parametros = new URLSearchParams();
    if (estado.dias) parametros.set('dias', estado.dias);
    if (estado.texto.trim()) parametros.set('texto', estado.texto.trim());
    if (continuar && registros.length) parametros.set('antes_de', registros.at(-1).id);
    mais.disabled = true;
    try {
      const dados = await requisitar(`/api/auditoria?${parametros}`);
      if (meu !== pedido) return;
      registros = continuar ? registros.concat(dados.registros) : dados.registros;
      temMais = dados.tem_mais;
      desenhar();
    } catch (erro) {
      if (meu === pedido) resultado.textContent = erro.message;
    } finally {
      mais.disabled = false;
    }
  }

  let espera = null;
  busca.addEventListener('input', () => {
    estado.texto = busca.value;
    clearTimeout(espera);
    espera = setTimeout(() => buscar(), 300);
  });
  periodo.addEventListener('change', () => { estado.dias = periodo.value; buscar(); });
  mais.addEventListener('click', () => buscar(true));

  conteudo.replaceChildren(
    elemento('section', { classe: 'painel-admin' },
      elemento('div', { classe: 'admin-cabecalho' },
        elemento('div', {},
          elemento('h1', { texto: 'Auditoria' }),
          elemento('p', {
            classe: 'admin-dica',
            texto: 'Ações feitas na Administração e em Manutenções, logins e tentativas de login que falharam. Senhas nunca aparecem aqui.'
          }))),
      elemento('div', { classe: 'consulta-filtros kanban-filtros admin-busca', attrs: { role: 'search' } },
        elemento('label', { classe: 'filtro filtro-texto' }, elemento('span', { texto: 'Buscar' }), busca),
        elemento('label', { classe: 'filtro' }, elemento('span', { texto: 'Período' }), periodo),
        elemento('div', { classe: 'filtro-acoes' }, resultado)),
      elemento('div', { classe: 'admin-tabela-rolagem' },
        elemento('table', { classe: 'admin-tabela admin-tabela-compacta auditoria-tabela' },
          elemento('thead', {}, elemento('tr', {},
            ...['Quando', 'Quem', 'Ação', 'Alvo', 'Detalhes', 'IP'].map((t) => elemento('th', { texto: t })))),
          corpo)),
      elemento('div', { classe: 'auditoria-rodape' }, mais)));

  await buscar();
}
