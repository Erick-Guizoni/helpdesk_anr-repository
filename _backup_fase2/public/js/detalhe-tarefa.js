function formatarData(valor) {
  if (!valor) return "Não informada";

  const data = new Date(valor);

  return Number.isNaN(data.getTime())
    ? "Não informada"
    : data.toLocaleString("pt-BR", {
        dateStyle: "short",
        timeStyle: "short",
      });
}

function elemento(tag, classe, texto) {
  const no = document.createElement(tag);

  if (classe) no.className = classe;
  if (texto != null) no.textContent = String(texto);

  return no;
}

function campo(rotulo, valor) {
  const bloco = elemento("div", "detalhe-campo");

  bloco.append(
    elemento("span", "detalhe-rotulo", rotulo),
    elemento("strong", "detalhe-valor", valor ?? "—"),
  );

  return bloco;
}

function painel(titulo, classe = "") {
  const secao = elemento("section", `detalhe-painel ${classe}`.trim());

  secao.append(elemento("h3", "", titulo));

  return secao;
}

function textoDescricao(html) {
  // Converte as quebras e entidades do texto recebido sem inserir
  // o HTML da API diretamente na página.
  const conversor = document.createElement("textarea");

  conversor.innerHTML = String(html || "").replace(/<br\s*\/?>/gi, "\n");

  return conversor.value || "Sem descrição.";
}

export async function abrirDetalheTarefa(id) {
  if (document.querySelector("#modal-detalhe-tarefa")) return;

  const dialog = elemento("dialog", "modal-detalhe-tarefa");
  dialog.id = "modal-detalhe-tarefa";
  dialog.setAttribute("aria-labelledby", "detalhe-tarefa-titulo");

  const topo = elemento("header", "detalhe-topo");
  const cabecalho = elemento("div", "detalhe-cabecalho");

  cabecalho.append(
    elemento(
      "span",
      "detalhe-sobretitulo",
      "HELPDESK ANR · DETALHES DA TAREFA",
    ),
  );

  const titulo = elemento("h2", "", `Tarefa #${id}`);
  titulo.id = "detalhe-tarefa-titulo";
  cabecalho.append(titulo);

  const fechar = elemento("button", "detalhe-fechar", "×");
  fechar.type = "button";
  fechar.setAttribute("aria-label", "Fechar detalhes da tarefa");
  fechar.addEventListener("click", () => dialog.close());

  topo.append(cabecalho, fechar);

  const corpo = elemento("div", "detalhe-corpo", "Carregando tarefa...");
  corpo.setAttribute("aria-live", "polite");

  dialog.append(topo, corpo);

  dialog.addEventListener("close", () => dialog.remove());

  dialog.addEventListener("click", (evento) => {
    if (evento.target === dialog) dialog.close();
  });

  document.body.append(dialog);
  dialog.showModal();

  try {
    const resposta = await fetch(`/api/tarefas/${encodeURIComponent(id)}`, {
      credentials: "same-origin",
    });

    const dados = await resposta.json();

    if (!resposta.ok) {
      throw new Error(dados.erro || "Não foi possível carregar a tarefa.");
    }

    if (!dialog.isConnected) return;

    const { tarefa, destinos = [], checklist = [], historico = [] } = dados;

    titulo.textContent = `#${tarefa.id} — ${tarefa.titulo}`;

    const resumo = painel("Visão geral", "detalhe-resumo");
    const grade = elemento("div", "detalhe-grade");

    grade.append(
      campo("Autor", tarefa.autor),
      campo("Filial", tarefa.empresa_origem),
      campo("Prioridade", tarefa.prioridade),
      campo("Status", tarefa.status),
      campo("Criada em", formatarData(tarefa.criado_em)),
      campo("Data inicial", formatarData(tarefa.data_inicio)),
      campo("Vencimento", formatarData(tarefa.vencimento)),
    );

    resumo.append(grade);

    const valorStatusTarefa = [...grade.querySelectorAll(".detalhe-campo")]
      .find(
        (bloco) =>
          bloco.querySelector(".detalhe-rotulo")?.textContent === "Status",
      )
      ?.querySelector(".detalhe-valor");

    const descricao = painel("Descrição", "detalhe-descricao");

    descricao.append(
      elemento("p", "detalhe-texto", textoDescricao(tarefa.descricao_html)),
    );

    const secaoDestinos = painel("Destinos e responsáveis", "detalhe-destinos");

    if (!destinos.length) {
      secaoDestinos.append(
        elemento("p", "detalhe-vazio", "Nenhum destino cadastrado."),
      );
    }

    for (const destino of destinos) {
      const bloco = elemento("div", "detalhe-destino");

      bloco.append(
        elemento("strong", "", destino.setor || "Setor não informado"),
      );

      bloco.append(elemento("span", "", destino.assunto || "Sem assunto"));

      for (const pessoa of destino.responsaveis || []) {
        const linhaPessoa = elemento(
          "p",
          "",
          `${pessoa.nome} (${pessoa.status})`,
        );

        if (pessoa.minha_atribuicao && pessoa.status !== "CANCELADA") {
          const erroAcao = elemento("span", "detalhe-erro");
          erroAcao.setAttribute("role", "alert");

          const botao = elemento("button", "detalhe-acao");

          function atualizarBotao() {
            const acao =
              pessoa.status === "PENDENTE"
                ? "Iniciar"
                : pessoa.status === "EM_ANDAMENTO"
                  ? "Finalizar"
                  : null;

            botao.hidden = !acao;
            if (acao) botao.textContent = `${acao} minha atribuição`;
          }

          atualizarBotao();

          botao.addEventListener("click", async () => {
            const novoStatus =
              pessoa.status === "PENDENTE" ? "EM_ANDAMENTO" : "CONCLUIDA";

            botao.disabled = true;
            erroAcao.textContent = "";

            try {
              const resposta = await fetch(
                `/api/tarefas/${encodeURIComponent(tarefa.id)}` +
                  `/atribuicoes/${encodeURIComponent(pessoa.atribuicao_id)}/status`,
                {
                  method: "PATCH",
                  credentials: "same-origin",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ status: novoStatus }),
                },
              );

              const dados = await resposta.json();

              if (!resposta.ok) {
                throw new Error(
                  dados.erro || "Não foi possível atualizar a atribuição.",
                );
              }

              pessoa.status = dados.status_atribuicao;

              if (!dialog.isConnected) return;

              linhaPessoa.textContent = `${pessoa.nome} (${pessoa.status})`;
              if (valorStatusTarefa) {
                valorStatusTarefa.textContent = dados.status_tarefa;
              }
              atualizarBotao();

              if (dados.alterado) {
                adicionarEventoHistorico(dados.evento, "Você");
              }
            } catch (erro) {
              if (dialog.isConnected) {
                erroAcao.textContent =
                  erro.message || "Não foi possível atualizar a atribuição.";
              }
            } finally {
              botao.disabled = false;
            }
          });

          bloco.append(linhaPessoa, botao, erroAcao);
        } else {
          bloco.append(linhaPessoa);
        }
      }

      if (!destino.responsaveis?.length) {
        bloco.append(elemento("p", "", "Sem responsáveis"));
      }

      secaoDestinos.append(bloco);
    }

    const secaoChecklist = painel("Checklist", "detalhe-checklist");
    const mensagemChecklist = elemento("p", "detalhe-erro");
    mensagemChecklist.setAttribute("role", "alert");

    if (!checklist.length) {
      secaoChecklist.append(
        elemento("p", "detalhe-vazio", "Nenhum item cadastrado."),
      );
    } else {
      const lista = elemento("ul", "detalhe-lista");

      for (const item of checklist) {
        const linha = elemento("li", item.concluido ? "concluido" : "");
        const marcador = elemento("button", "detalhe-marcador");
        const texto = elemento("span", "", item.texto);

        marcador.type = "button";
        marcador.textContent = item.concluido ? "✓" : "";
        marcador.setAttribute("aria-pressed", String(item.concluido));
        marcador.setAttribute(
          "aria-label",
          `${item.concluido ? "Desmarcar" : "Marcar"}: ${item.texto}`,
        );

        marcador.addEventListener("click", async () => {
          marcador.disabled = true;
          mensagemChecklist.textContent = "";

          try {
            const resposta = await fetch(
              `/api/tarefas/${encodeURIComponent(tarefa.id)}` +
                `/checklist/${encodeURIComponent(item.id)}`,
              {
                method: "PATCH",
                credentials: "same-origin",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ concluido: !item.concluido }),
              },
            );

            const dados = await resposta.json();

            if (!resposta.ok) {
              throw new Error(
                dados.erro || "Não foi possível atualizar o checklist.",
              );
            }

            // Atualiza a interface somente após a confirmação do servidor.
            item.concluido = dados.item.concluido;
            linha.classList.toggle("concluido", item.concluido);
            marcador.textContent = item.concluido ? "✓" : "";
            marcador.setAttribute("aria-pressed", String(item.concluido));
            marcador.setAttribute(
              "aria-label",
              `${item.concluido ? "Desmarcar" : "Marcar"}: ${item.texto}`,
            );

            if (dados.alterado && dialog.isConnected) {
              adicionarEventoHistorico(dados.evento, "Você");
            }
          } catch (erro) {
            if (dialog.isConnected) {
              mensagemChecklist.textContent =
                erro.message || "Não foi possível atualizar o checklist.";
            }
          } finally {
            marcador.disabled = false;
          }
        });

        linha.append(marcador, texto);
        lista.append(linha);
      }

      secaoChecklist.append(lista);
    }

    secaoChecklist.append(mensagemChecklist);

    const secaoHistorico = painel("Histórico", "detalhe-historico");
    const vazioHistorico = elemento(
      "p",
      "detalhe-vazio",
      "Nenhum evento registrado.",
    );
    const listaHistorico = elemento("ol", "detalhe-timeline");

    secaoHistorico.append(vazioHistorico, listaHistorico);

    function adicionarEventoHistorico(evento, autor = "Sistema") {
      vazioHistorico.hidden = true;

      const linha = elemento("li");
      linha.append(
        elemento("strong", "", evento.acao || "Evento"),
        elemento("span", "", `${autor} · ${formatarData(evento.criado_em)}`),
      );

      if (evento.detalhes) {
        linha.append(elemento("p", "", evento.detalhes));
      }

      listaHistorico.append(linha);
    }

    for (const evento of historico) {
      adicionarEventoHistorico(evento, evento.autor || "Sistema");
    }

    corpo.replaceChildren(
      resumo,
      descricao,
      secaoDestinos,
      secaoChecklist,
      secaoHistorico,
    );
  } catch (erro) {
    if (dialog.isConnected) {
      corpo.textContent = erro.message || "Não foi possível carregar a tarefa.";
    }
  }
}
