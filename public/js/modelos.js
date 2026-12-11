// Aba "Gerenciar modelos": administradores e GESTORES GERAL criam, editam e
// excluem tarefas modelo. Todos os usuários usam os modelos ao criar tarefa
// (lista "Usar um modelo" no Criar tarefa); só esta aba é restrita.

import { requisitar } from '/js/api.js';
import { elemento, toast } from '/js/ui.js';
import { linhaCabecalho, ordenar, normalizar } from '/js/tabela-ordenavel.js';

const COLUNAS = [
  { chave: 'id', rotulo: 'Nº', valor: (m) => m.id },
  { chave: 'titulo', rotulo: 'Modelo' },
  { chave: 'destino', rotulo: 'Setor', valor: (m) => m.setores ?? '' },
  { chave: 'pessoas', rotulo: 'Pessoas', valor: (m) => m.pessoas },
  { chave: 'itens', rotulo: 'Itens', valor: (m) => m.itens },
  { chave: 'criador_nome', rotulo: 'Criado por' },
  { chave: 'acoes', rotulo: 'Ações', ordenavel: false }
];

const estado = { texto: '', ordem: { coluna: '', direcao: 'asc' } };
let conteudoAtual = null;

export async function carregarModelos(conteudo) {
  conteudoAtual = conteudo;
  const { itens, pode_gerenciar: podeGerenciar } = await requisitar('/api/tarefas/modelos');

  if (!podeGerenciar) {
    conteudo.replaceChildren(elemento('p', {
      classe: 'vazio', texto: 'Só administradores e gestores gerais gerenciam modelos.'
    }));
    return;
  }

  const recarregar = () => carregarModelos(conteudoAtual);

  const novo = elemento('button', {
    classe: 'botao-acao', texto: '+ Novo modelo', attrs: { type: 'button' }
  });
  novo.addEventListener('click', async () => {
    const { abrirCriarTarefa } = await import('/js/criar-tarefa.js');
    abrirCriarTarefa({ modelo: true, aoCriar: recarregar });
  });

  const busca = elemento('input', {
    attrs: {
      type: 'search', value: estado.texto, autocomplete: 'off',
      placeholder: 'Nome, setor ou nº', 'aria-label': 'Buscar modelo'
    }
  });
  const resultado = elemento('span', { classe: 'admin-dica-inline' });
  const cabecalho = elemento('thead', {});
  const corpo = elemento('tbody', {});

  function desenhar() {
    cabecalho.replaceChildren(linhaCabecalho(COLUNAS, estado.ordem, desenhar));
    const termo = normalizar(estado.texto.trim().replace(/^#/, ''));
    const visiveis = ordenar(itens.filter((m) => !termo ||
      normalizar(`${m.id} ${m.titulo} ${m.setores ?? ''} ${m.criador_nome}`).includes(termo)),
    COLUNAS, estado.ordem);

    resultado.textContent = visiveis.length === itens.length
      ? `${itens.length} modelo${itens.length === 1 ? '' : 's'}`
      : `${visiveis.length} de ${itens.length} modelos`;

    if (!visiveis.length) {
      corpo.replaceChildren(elemento('tr', {}, elemento('td', {
        classe: 'vazio-inline',
        texto: itens.length ? 'Nenhum modelo encontrado para esta busca.' : 'Nenhum modelo cadastrado. Clique em "+ Novo modelo".',
        attrs: { colspan: String(COLUNAS.length) }
      })));
      return;
    }

    corpo.replaceChildren(...visiveis.map((modelo) => {
      const editar = elemento('button', { texto: 'Editar', attrs: { type: 'button', title: 'Abrir o modelo para editar título, descrição, pessoas e checklists' } });
      editar.addEventListener('click', async () => {
        const { abrirDetalheTarefa } = await import('/js/detalhe-tarefa.js');
        abrirDetalheTarefa(modelo.id, { aoFechar: recarregar });
      });

      const usar = elemento('button', { texto: 'Usar', attrs: { type: 'button', title: 'Criar uma tarefa a partir deste modelo' } });
      usar.addEventListener('click', async () => {
        usar.disabled = true;
        try {
          const [dados, { abrirCriarTarefa }] = await Promise.all([
            requisitar(`/api/tarefas/${modelo.id}`), import('/js/criar-tarefa.js')]);
          abrirCriarTarefa({ copiarDe: dados });
        } catch (erro) {
          toast('Não foi possível abrir o modelo', { tipo: 'erro', detalhe: erro.message });
        } finally {
          usar.disabled = false;
        }
      });

      const excluir = elemento('button', { texto: 'Excluir', attrs: { type: 'button' } });
      excluir.addEventListener('click', async () => {
        const { pedirTextoEData } = await import('/js/finalizar.js');
        const resposta = await pedirTextoEData({
          titulo: 'Excluir modelo',
          dica: `#${modelo.id} — ${modelo.titulo}. O modelo sai da lista (as tarefas já criadas a partir dele não mudam).`,
          rotulo: 'Motivo', obrigatorio: false, botao: 'Excluir modelo', perigo: true,
          placeholder: 'Opcional.'
        });
        if (!resposta) return;
        excluir.disabled = true;
        try {
          await requisitar(`/api/tarefas/${modelo.id}/cancelar`, {
            method: 'POST', body: JSON.stringify({ motivo: resposta.texto })
          });
          toast('Modelo excluído', { tipo: 'sucesso', detalhe: `#${modelo.id} — ${modelo.titulo}` });
          recarregar();
        } catch (erro) {
          toast('Não foi possível excluir', { tipo: 'erro', detalhe: erro.message });
          excluir.disabled = false;
        }
      });

      const destino = modelo.setores ?? '';
      return elemento('tr', {},
        elemento('td', { texto: `#${modelo.id}` }),
        elemento('td', { classe: 'modelos-titulo' },
          elemento('button', { classe: 'link-modelo', texto: modelo.titulo, attrs: { type: 'button' } })),
        elemento('td', { texto: destino || '—' }),
        elemento('td', { texto: String(modelo.pessoas) }),
        elemento('td', { texto: String(modelo.itens) }),
        elemento('td', { texto: modelo.criador_nome }),
        elemento('td', { classe: 'modelos-acoes' }, editar, usar, excluir));
    }));
    // O nome também abre o modelo.
    corpo.querySelectorAll('.link-modelo').forEach((botao) => {
      botao.addEventListener('click', () => botao.closest('tr').querySelector('.modelos-acoes button').click());
    });
  }

  let espera = null;
  busca.addEventListener('input', () => {
    clearTimeout(espera);
    espera = setTimeout(() => { estado.texto = busca.value; desenhar(); }, 150);
  });

  conteudo.replaceChildren(
    elemento('section', { classe: 'painel-admin painel-modelos' },
      elemento('div', { classe: 'admin-cabecalho' },
        elemento('div', {},
          elemento('h1', { texto: 'Gerenciar modelos' }),
          elemento('p', {
            classe: 'admin-dica',
            texto: 'Processos salvos para reutilizar. Todos usam os modelos ao criar uma tarefa; só administradores e gestores gerais criam e editam.'
          })),
        novo),
      elemento('div', { classe: 'consulta-filtros kanban-filtros admin-busca', attrs: { role: 'search' } },
        elemento('label', { classe: 'filtro filtro-texto' }, elemento('span', { texto: 'Buscar' }), busca),
        elemento('div', { classe: 'filtro-acoes' }, resultado)),
      elemento('div', { classe: 'admin-tabela-rolagem' },
        elemento('table', { classe: 'admin-tabela admin-tabela-compacta tabela-modelos' }, cabecalho, corpo))));

  desenhar();
}
