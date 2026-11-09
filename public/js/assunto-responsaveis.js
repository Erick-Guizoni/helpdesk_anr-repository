import { requisitar } from '/js/api.js';

export async function carregarResponsaveisAssuntos(conteudo) {
  conteudo.replaceChildren();

  const secao = document.createElement('section');
  secao.className = 'painel-admin';

  const titulo = document.createElement('h1');
  titulo.textContent = 'Responsáveis por assunto';

  const orientacao = document.createElement('p');
  orientacao.textContent =
    'Selecione o setor e o assunto. Marque as pessoas autorizadas a receber tarefas desse assunto.';

  const campoSetor = document.createElement('label');
  campoSetor.textContent = 'Setor ';
  const selectSetor = document.createElement('select');
  campoSetor.append(selectSetor);

  const campoAssunto = document.createElement('label');
  campoAssunto.textContent = 'Assunto ';
  const selectAssunto = document.createElement('select');
  campoAssunto.append(selectAssunto);

  const aviso = document.createElement('p');
  aviso.setAttribute('role', 'status');
  aviso.setAttribute('aria-live', 'polite');

  const lista = document.createElement('div');
  lista.className = 'responsaveis-lista';

  const salvar = document.createElement('button');
  salvar.type = 'button';
  salvar.className = 'botao botao-principal';
  salvar.textContent = 'Salvar responsáveis';

  secao.append(
    titulo, orientacao, campoSetor, campoAssunto, aviso, lista, salvar
  );
  conteudo.append(secao);

  let dados;

  try {
    dados = await requisitar('/api/usuarios/assuntos/responsaveis');
  } catch (erro) {
    aviso.textContent = erro.message;
    salvar.disabled = true;
    return;
  }

  const setores = [...new Map(
    dados.assuntos.map((assunto) => [
      assunto.setor_id,
      { id: assunto.setor_id, nome: assunto.setor }
    ])
  ).values()];

  selectSetor.append(new Option('Selecione o setor...', ''));
  for (const setor of setores) {
    selectSetor.append(new Option(setor.nome, setor.id));
  }

  function mostrarAssuntos() {
    selectAssunto.replaceChildren(new Option('Selecione o assunto...', ''));

    for (const assunto of dados.assuntos.filter(
      (item) => String(item.setor_id) === selectSetor.value
    )) {
      selectAssunto.append(new Option(assunto.nome, assunto.id));
    }

    lista.replaceChildren();
    salvar.disabled = true;
    aviso.textContent = '';
  }

  function mostrarResponsaveis() {
    lista.replaceChildren();
    aviso.textContent = '';

    const assunto = dados.assuntos.find(
      (item) => String(item.id) === selectAssunto.value
    );

    if (!assunto) {
      salvar.disabled = true;
      return;
    }

    if (assunto.permite_responsavel_livre) {
      aviso.textContent =
        '“Outros Assuntos” aceita qualquer usuário ativo do setor; não precisa de configuração.';
      salvar.disabled = true;
      return;
    }

    const candidatos = dados.usuarios.filter((usuario) =>
      usuario.setor_id === assunto.setor_id &&
      (!assunto.somente_gestor || usuario.perfil_id === 2)
    );

    const selecionados = new Set(
      dados.vinculados
        .filter((vinculo) => vinculo.assunto_id === assunto.id)
        .map((vinculo) => vinculo.usuario_id)
    );

    if (assunto.somente_gestor) {
      const restricao = document.createElement('p');
      restricao.textContent = 'Assunto restrito: apenas gestores deste setor.';
      lista.append(restricao);
    }

    if (candidatos.length === 0) {
      const vazio = document.createElement('p');
      vazio.textContent = 'Não há usuários elegíveis neste setor.';
      lista.append(vazio);
    }

    for (const usuario of candidatos) {
      const label = document.createElement('label');
      label.className = 'responsavel-item';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = usuario.id;
      checkbox.checked = selecionados.has(usuario.id);

      const nome = document.createElement('span');
      nome.textContent = usuario.nome;

      label.append(checkbox, nome);
      lista.append(label);
    }

    salvar.disabled = candidatos.length === 0;
  }

  selectSetor.addEventListener('change', mostrarAssuntos);
  selectAssunto.addEventListener('change', mostrarResponsaveis);

  salvar.addEventListener('click', async () => {
    const assuntoId = selectAssunto.value;
    if (!assuntoId) return;

    const usuarioIds = [...lista.querySelectorAll('input:checked')]
      .map((input) => Number(input.value));

    salvar.disabled = true;
    aviso.textContent = 'Salvando...';

    try {
      const resposta = await requisitar(
        `/api/usuarios/assuntos/${assuntoId}/responsaveis`,
        {
          method: 'PUT',
          body: JSON.stringify({ usuario_ids: usuarioIds })
        }
      );

      dados.vinculados = dados.vinculados.filter(
        (vinculo) => String(vinculo.assunto_id) !== assuntoId
      );

      dados.vinculados.push(...usuarioIds.map((usuarioId) => ({
        assunto_id: Number(assuntoId),
        usuario_id: usuarioId
      })));

      aviso.textContent = resposta.mensagem;
    } catch (erro) {
      aviso.textContent = erro.message;
    } finally {
      salvar.disabled = false;
    }
  });
}
