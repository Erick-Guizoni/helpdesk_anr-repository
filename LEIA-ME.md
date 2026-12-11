# Helpdesk ANR

Plataforma interna de chamados (tarefas, urgências e reuniões), acessada pela VPN.
Node.js + Express 5, PostgreSQL (schema `help001`) e HTML/CSS/JS puro, sem framework.

## Rodar

| O que | Como |
| --- | --- |
| Desenvolver | `npm run dev` (reinicia sozinho a cada alteração) |
| Aplicar mudanças no banco | `npm run migrar` (aplica só os arquivos novos de `sql/migracoes/`) |
| Criar o primeiro administrador | `npm run criar-admin` |
| Deixar no ar como serviço | `instalar-servico.bat` (pede administrador) |
| Tirar do serviço | `remover-servico.bat` |
| Backup agora | `backup-agora.bat` (botão direito > Executar como administrador) |
| Reiniciar depois de uma atualização | `reiniciar-servico.bat` (pede administrador; mostra o log e se o site respondeu) |
| Parar o Helpdesk (tirar do ar) | `encerrar-servico.bat` (pede administrador; para até rodar o `reiniciar-servico.bat` ou o servidor reiniciar) |

Com o serviço instalado, o servidor sobe sozinho quando o PC liga, é conferido a
cada 5 minutos e o backup roda todo dia às 02:00. Antes de usar `npm run dev`,
rode `remover-servico.bat` (os dois usam a mesma porta).

## .env

```
PGHOST=localhost
PGPORT=5432
PGDATABASE=...
PGUSER=...
PGPASSWORD=...
SESSION_SECRET=...        (32 caracteres ou mais)
HOST=192.168.0.162        (IP da VPN em que o servidor atende)
PORT=80                   (80 = endereço sem ":porta"; padrão 3000)
FUSO_HORARIO=America/Sao_Paulo   (opcional)
TRUST_PROXY=loopback      (só com IIS na frente; ver abaixo)
```

## IIS na frente (servidor de produção)

No servidor, o IIS atende `http://helpdesk-anr.com.br` na porta 80 e
encaminha para o Node em `127.0.0.1:3000`. Instale no IIS os módulos
"URL Rewrite" e "Application Request Routing" e rode, como administrador,
`scripts\windows\iis\configurar-iis.ps1`. No `.env`: `HOST=127.0.0.1`,
`PORT=3000`, `TRUST_PROXY=loopback`.

## Endereço (http://helpdesk-anr.com)

O sistema abre em `/` e o login em `/login` (os antigos `/app.html` e
`/login.html` redirecionam). Para usar o nome no lugar do IP:

1. No `.env`, `PORT=80` e reinicie o servidor (sem porta no endereço).
2. Cadastre o nome apontando para o IP do servidor (192.168.0.162):
   - com servidor DNS na rede/VPN: um registro A `helpdesk-anr.com` uma vez só;
   - sem DNS: rode `scripts\windows\endereco\configurar-endereco.bat` em
     cada computador (grava no arquivo hosts; pede administrador).

### Configurar cada computador (endereço + avisos do Windows)

Rode `configurar-computador.bat` (na pasta do helpdesk) uma vez em cada PC.
Ele pede administrador e faz três coisas de uma vez:

1. grava `192.168.0.223  helpdesk-anr.com.br` no arquivo hosts (o nome passa
   a abrir o helpdesk);
2. libera no Chrome e no Edge os avisos no canto da tela (como o WhatsApp
   Web), gravando a política OverrideSecurityRestrictionsOnInsecureOrigin;
3. libera o som do helpdesk no Chrome e no Edge (política AutoplayAllowlist),
   para os bipes tocarem mesmo sem clicar na página antes.

No fim, testa se o endereço responde. Depois: fechar e abrir o navegador,
entrar em http://helpdesk-anr.com.br e, no sino, "Receber avisos no
Windows". Se o IP do servidor mudar, ajuste `IP=` no topo do .bat e rode de
novo (ele troca a linha antiga). Com um servidor DNS na rede, dá para
cadastrar o nome lá uma vez só e usar o .bat só pelos avisos.

## Zerar as tarefas

`zerar-tarefas.bat` faz backup, pede confirmação (digitar ZERAR) e apaga
tarefas, anexos, notificações e, se você escolher, reuniões. A numeração
volta para #1. Usuários, empresas, setores e assuntos ficam.

## Estrutura

```
server/
  index.js                 monta o app e inicia os relógios
  db.js                    conexão (bigint vira Number)
  middleware/
    auth.js                carregarUsuario, exigirPerfil(1 admin, 2 gestor)
    origem.js              bloqueia escrita vinda de outro site
    permissao.js           podeVerTarefa, podeEncaminhar
  routes/
    auth.js                login, troca de senha, logout, /api/me
    tarefas.js             monta /api/tarefas (guarda de modelo) e registra
                           os módulos abaixo, sempre na mesma ordem
    tarefas/comum.js       funções e constantes compartilhadas
    tarefas/listas.js      pessoas, modelos, quadro, catálogo, urgentes, caixa
    tarefas/detalhe.js     detalhe, item do checklist, status da atribuição
    tarefas/criar.js       criar tarefa
    tarefas/atendimento.js abrir, planejamento, menções, mensagens
    tarefas/checklist.js   adicionar/excluir itens
    tarefas/responsaveis.js encaminhar, remover pessoa
    tarefas/edicao.js      título, descrição, atribuir pessoas, recorrência
    tarefas/prazos.js      cancelar, vencimento, pedidos de prazo
    tarefas/checklist-config.js ordem, pessoas, lembrete, texto, grupos
    tarefas/gestao.js      tornar urgente, modelo
    anexos.js              upload sem multer (até 25 MB) e download protegido
    reunioes.js            reuniões
    consulta.js            consulta de gestor/admin + CSV
    empresas.js            cadastro de empresas (admin)
    usuarios.js            cadastro de usuários (admin), desconectar aparelhos
    auditoria.js           Administração > Auditoria (admin)
    treinamentos.js        aba Treinamentos (vídeos, PDFs, slides, imagens)
    manutencoes.js         manutenções e painel Novidades
    painel.js              números da página inicial
    notificacoes.js        sino: últimas notificações e marcar como lidas
    setores.js             cadastro de setores (admin)
    eventos.js             conexão de avisos em tempo real (SSE)
  services/
    sse.js                 envia avisos para quem está com o app aberto
    urgencia.js            relógio: gestor avisado aos 2 min, prazo aos 5 min
    avisos.js              grava no sino e manda em tempo real
    recorrencia.js         cria as próximas ocorrências das tarefas recorrentes
    auditoria.js           grava a auditoria (middleware das rotas de admin + logins)
  uploads/                 anexos (fora do Git)
public/
  app.html, login.html
  css/base.css             variáveis de cor, fonte, topo, home
  css/kanban.css           telas de lista (quadro, caixa, urgentes, reuniões, consulta)
  css/modais.css           modais (criar tarefa, detalhe, reunião)
  js/api.js                requisitar(): única função de chamada à API
  js/ui.js                 elemento(), datas, toast, som de alerta
  js/eventos.js            avisos em tempo real e contadores das abas
  js/notificacoes.js       sino de notificações do topo
  js/mencoes.js            @menções na caixa de resposta
  js/setores.js            Administração > Setores
  js/tabela-ordenavel.js   cabeçalho clicável e busca das tabelas da Administração
  js/robo-urgente.js       robô-trator que bate na tela nas urgentes paradas
  css/robo.css             animação do robô
  js/<tela>.js             um módulo por aba, carregado sob demanda
sql/
  help001.sql              instalação inicial (só em banco novo)
  migracoes/               mudanças numeradas, aplicadas por npm run migrar
scripts/                   migrar, criar-admin e scripts do Windows
```

## Regras de negócio

- **Urgente** é uma tarefa com prioridade URGENTE. Quem recebe ouve um bipe
  forte na hora. Se em 2 minutos da chegada ela não foi resolvida (aberta ou
  não), recebe aviso com bipe próprio só quem é do setor do responsável e tem
  perfil GESTOR ou GESTORES GERAL (cada um só dos alertas do seu setor). Depois
  de aberta, o responsável tem 5 minutos; passou disso, o prazo fica excedido.
- **Sino de notificações**: tudo o que chega (tarefa nova, urgente, resposta,
  tarefa concluída, reunião, alertas de urgência) fica gravado e aparece no
  sino, inclusive para quem estava com o app fechado. Abrir a tarefa marca as
  notificações dela como lidas. Lidas há mais de 90 dias são apagadas.
- **Som**: o navegador só toca som depois de um clique na página. Enquanto
  estiver bloqueado, o topo mostra o botão "Ativar som".
- **Senha**: de 8 a 72 caracteres.
- **@menções**: na resposta de uma tarefa, "@" lista quem participa dela (quem
  criou, responsáveis e gestores dos setores). Quem é mencionado recebe aviso
  e notificação de menção.
- **Checklists com nome**: uma tarefa pode ter várias checklists (ex.:
  "Checklist Erick"), cada uma com seus itens e progresso.
- **Copiar tarefa**: o botão "Copiar tarefa" no detalhe (ou o campo "Copiar de
  outra tarefa" no criar) preenche uma nova tarefa com título, descrição,
  prioridade, destinos, responsáveis e checklists. Anexos e recorrência não vão.
- **Excluir do checklist**: a lixeira aparece só para quem criou o item. A
  checklist com nome inteira só pode ser excluída se todos os itens forem da
  pessoa. Toda exclusão vai para o histórico.
- **Robô das urgências**: enquanto houver urgente SUA que ninguém começou a
  atender, a cada 45 s um trator entra, vira robô, bate na tela (TOC TOC) e o vidro trinca,
  com som; o balão mostra a tarefa. Some sozinho em ~10 s e não bloqueia
  cliques. Com "reduzir movimento" do Windows, aparece só o balão e o som.
- **Administração**: Usuários, Empresas e Setores têm busca/filtros e
  ordenação clicando no título da coluna. Setor novo ganha o próximo código
  livre e já pode receber tarefas; só dá para desativar setor sem
  usuários ativos. A coluna Gestores avisa setor sem gestor (ninguém recebe
  o alerta de urgência dele).
- **Banco**: o servidor aplica sozinho as migrações pendentes ao iniciar.
- **Recorrência "ao concluir"**: a próxima nasce com o vencimento anterior
  avançado pela frequência (venceu 10/11, mensal → 10/12), sempre DEPOIS do
  dia em que foi finalizada (diária finalizada em 17/11 → próxima 18/11). Sem
  vencimento, a próxima começa no próximo dia/semana/mês a partir de hoje.
- **Atrasada** é outra coisa: o vencimento passou.
- **Quadro "Atribuídas a mim"**: arrastar muda só o planejamento de quem
  recebeu; o vencimento do criador não muda e a mudança vai para o histórico.
  Vencida sem plano vai para Atrasadas. Se o responsável replanejou, vale a
  data do plano e o cartão mostra "Venceu em dd/mm"; se o plano também
  passar, aí vai para Atrasadas. Mudar o plano (arrastar ou "Mover...")
  pede um motivo obrigatório, que fica no histórico.
- **Quem vê uma tarefa**: quem criou, quem recebeu (ou recebeu e repassou),
  o gestor do setor de algum destino, o administrador e perfis com "vê todos
  os setores".
- **Perfis** (Administração > Perfis): ADMINISTRADOR e GESTOR têm regras
  próprias. Os outros podem ter "Vê todos os setores" (Consulta, Urgentes de todos os
  setores). (A opção "Recebe de qualquer assunto" saiu da tela junto com os
  assuntos; o valor gravado no banco ficou como estava.)
- **Vários perfis por usuário**: no cadastro do usuário há o perfil principal
  e os "Perfis adicionais" (ex.: João = GESTOR + ADMINISTRADOR + GESTORES
  GERAL). A pessoa soma o que todos os perfis permitem: é administrador se
  algum perfil for ADMINISTRADOR, gestor do próprio setor se algum for GESTOR,
  e herda as opções dos perfis coringa.
- **Editar título**: o lápis ao lado do título aparece só para quem criou a
  tarefa (e o administrador). A troca vai para o histórico (de/para).
- **Atribuir pessoas**: no detalhe, "+ Atribuir pessoas" abre o mesmo seletor de
  colaboradores do Criar tarefa (qualquer setor) e inclui sem tirar ninguém
  (diferente do Encaminhar). Podem usar: responsáveis, quem criou,
  administrador e perfis que veem todos os setores. Vale para tarefa em
  aberto. A API recebe `{ usuario_ids: [...] }` e cria um destino por setor.
- **Remover pessoa da tarefa**: no quadro Responsáveis, "Remover" ao lado de
  quem está com a tarefa em aberto. Podem usar: quem criou, o gestor do setor
  daquele destino, o administrador e perfis que veem todos os setores. Pede um
  motivo (opcional), fica no histórico e a pessoa é avisada. Quem foi removido
  não abre mais a tarefa (volta a ver se for atribuído de novo). Não remove a
  única pessoa da tarefa (use Encaminhar ou cancele). Se só sobrarem partes
  concluídas, a tarefa fica concluída.
- **Finalizar com mais de um responsável**: pergunta "Finalizar só a minha
  parte" (os outros continuam) ou "Finalizar para todos" (as partes em aberto
  ficam concluídas, o histórico diz quem finalizou e os demais recebem aviso).
- **Reabrir tarefa concluída**: quem concluiu a própria parte pode reabri-la
  (botão "Reabrir" no detalhe, ou arrastar o cartão de "Concluídas" para outra
  coluna no quadro). Pede o motivo, que vai para o histórico; a parte volta
  para "Em andamento" e quem criou e os outros responsáveis são avisados.
  Em tarefa recorrente "ao concluir", concluir de novo não cria outra cópia.
- **Editar descrição**: quem criou a tarefa (ou o administrador) clica em
  "✎ Editar" no quadro Descrição. Dá para colar prints (Ctrl+V). Fica no
  histórico, e quem está com a tarefa em aberto recebe aviso.
- **Editar reunião**: no detalhe de uma reunião agendada, o responsável, quem
  agendou ou o administrador clica em "✎ Editar reunião" e pode mudar nome,
  data, horário, link, descrição, responsável e colaboradores. Cada alteração
  fica salva no quadro "Alterações" (quem mudou, quando e o quê). Quem continua
  na reunião recebe aviso do que mudou, quem entrou recebe "nova reunião" e
  quem saiu recebe "você foi retirado".
- **Emojis**: o botão de carinha no canto da Descrição (criar e editar) e da
  caixa de resposta abre o pacote de 43 emojis vermelhos do Helpdesk (27 gerais e 16 do agro: trator, caminhão, milho, soja, trigo, silo, gado, chuva...). No
  texto fica o código (ex.: `:ok:`, `:urgente:`, `:joinha:`) e a tela mostra a
  figura. As figuras ficam em `public/img/emojis/` (SVG) e a lista em
  `public/js/emojis.js`; para criar mais, é só adicionar o SVG e a linha na lista.
- **Finalizar exige descrição**: ao finalizar (botão ou arrastando para
  Concluídas) é obrigatório dizer o que foi feito; o texto vai para o histórico
  e para o aviso de quem criou.
- **Cancelar tarefa**: quem criou vê "Cancelar tarefa" enquanto ninguém iniciou
  o atendimento. Motivo opcional, responsáveis avisados. Na Caixa de entrada
  há o filtro "Canceladas"; a Consulta já filtra por status Cancelada.
- **Vencimento**: quem criou tem o ✎ ao lado do vencimento para colocar,
  trocar ou tirar a data (pede motivo; histórico e aviso aos responsáveis).
  O responsável tem "Solicitar": pede nova data (ou tirar a data) com motivo;
  quem criou recebe aviso e aceita ou recusa na faixa amarela do detalhe. Só
  um pedido pendente por tarefa.
- **Checklist**: arrastar pela alça (⋮⋮) muda a ordem. O ícone de pessoa+
  (quem criou a tarefa ou o item) vincula pessoas da tarefa ao item: só elas
  marcam como feito e as iniciais aparecem à direita. O ícone de calendário
  coloca data de lembrete com descrição (balão abre o texto); no dia, a
  tarefa vai para "Hoje" no quadro (vale o lembrete mais próximo de itens não
  feitos, sem dono ou meus).
- **Alerta ao criar tarefa**: toda vez que a janela "Criar tarefa" abre,
  aparece o aviso "Atenção, seja objetivo e o mais específico possível"
  (fecha em "Entendi" ou Esc). O texto fica em public/js/criar-tarefa.js,
  função avisoAtencao.
- **Sino com abas**: "Pendentes" (não lidas) e "Lidas". Cada notificação tem
  um ✓ para marcar como lida (abrir a tarefa não marca como lida: só o ✓); "Marcar todas como lidas" passa tudo
  para Lidas. A linha dos avisos do Windows tem o botão "Testar", que mostra
  um aviso na hora e diz o que falta (endereço não liberado, permissão
  negada ou notificações desligadas no Windows). O sino também se confere
  sozinho a cada minuto, mesmo se o tempo real cair.
- **Filtro "Situação" em botões**: no quadro, Todas / Não iniciada / Em
  andamento / Concluída ficam como botões com a contagem de cada uma; um
  clique filtra. Com pouco espaço (zoom ou tela menor) os botões ficam só com
  o ponto e o número, sem quebrar linha, e o nome aparece ao passar o mouse.
  As barras de filtro (quadro, Consulta e Administração) têm o
  visual "soft": compactas, numa linha só quando cabe, campos escuros suaves.
  A Caixa de entrada segue o mesmo visual (busca, Recebidas/Enviadas, filtro
  lateral e lista).
- **Lembrete no quadro**: etiqueta roxa (contorno; roxo cheio quando chega
  o dia).
- **Uma conta por navegador**: o navegador guarda um login só. Se outra
  conta entrar em outra aba, as abas abertas avisam e recarregam com a conta
  atual, e o servidor recusa gravações feitas pela aba antiga (nada é salvo
  em nome da pessoa errada). Para usar duas contas ao mesmo tempo: janela
  anônima ou outro perfil do Chrome. As respostas da API saem sem cache
  (Cache-Control: no-store), para o IIS nunca entregar dados de uma pessoa a
  outra.
- **Edição ao mesmo tempo**: se duas pessoas editarem o título, a descrição ou
  uma reunião ao mesmo tempo, a segunda recebe um aviso em vez de apagar a
  alteração da primeira.
- **Botão Atualizar**: no fim da barra de abas; recarrega a tela aberta,
  os contadores e o sino sem recarregar a página inteira.
- **Avisos do Windows (como o WhatsApp Web)**: com o helpdesk aberto em
  segundo plano (minimizado ou em outra aba), cada notificação nova aparece
  no canto da tela; clicar abre a tarefa. Cada pessoa liga uma vez no sino
  ("Receber avisos no Windows"). Como o endereço é http, o Chrome/Edge
  bloqueiam esses avisos: rode uma vez em cada PC, como administrador,
  `scripts\windows\notificacoes\liberar-notificacoes.bat` (grava a política
  OverrideSecurityRestrictionsOnInsecureOrigin para os endereços do
  helpdesk; o navegador passa a dizer "gerenciado pela organização").
  Feche e abra o navegador depois. `desfazer-notificacoes.bat` remove.
  Com o navegador fechado não há aviso.
- **Editar recorrência**: no detalhe, "✎ Editar recorrência" (quem criou a
  tarefa ou o admin) muda frequência, dias, modo e término; vale a partir da
  próxima data (nunca cria para hoje ou para trás) e retoma uma série
  parada. Em tarefa comum, "↻ Tornar recorrente" transforma a tarefa na
  base de uma série. Fica no histórico.
- **Negrito, itálico e sublinhado na descrição**: botões N / I / S (ou
  Ctrl+B / Ctrl+I / Ctrl+U) na criação e na edição da descrição. Grava como
  no WhatsApp: *negrito*, _itálico_, __sublinhado__. Links http(s) na
  descrição viram clicáveis.
- **Temas**: escuro (Glass, padrão) e claro (GlassWhite). Os dois usam
  vidro fosco e desfoque (public/css/tema-glass.css) e a fonte Inter
  (fonts/inter-*.woff, licença OFL em fonts/INTER-LICENCA.txt); o claro
  acrescenta public/css/tema-claro.css. O botão "Tema claro / Tema escuro"
  no topo alterna (public/js/tema.js; cada pessoa escolhe, fica salvo no
  navegador). O visual clássico foi removido: quem estava nele volta ao
  escuro. Ao criar CSS novo com branco translúcido (rgb(255 255 255 / x))
  ou texto pastel, acrescente em tema-claro.css a versão para fundo claro
  (rgb(15 23 42 / x) / tom mais escuro), como explica o topo do arquivo.
- **Aviso de fim de expediente**: às 17:00, de segunda a sexta, aparece
  para todos que estão com o helpdesk aberto "Seu expediente está chegando
  ao fim..." com o total de tarefas em aberto e o botão "Ver minhas
  tarefas". Quem abrir entre 17:00 e 17:59 também vê; uma vez por dia. Usa
  o relógio do computador de cada um. Horário, dias e texto ficam no topo
  de public/js/fim-expediente.js.
- **Checklists: renomear e reordenar**: cada checklist (inclusive a primeira,
  "Checklist") tem um lápis ao lado do nome para renomear (quem criou a
  tarefa, o admin ou quem criou todos os itens dela; fica no histórico) e
  setas ↑ ↓ para mudar a ordem das checklists. Aparecem ao passar o mouse.
- **Janela da tarefa maior**: 1280px; com muita informação (checklists,
  conversa longa, várias pessoas) abre com até 1560px. A altura acompanha o
  conteúdo.
- **Quadro com 7 colunas** (Atribuídas a mim): Atrasadas (laranja), Hoje
  (amarelo), Amanhã (azul), Esta semana (roxo), Próximas (azul bebê), Sem
  vencimento (cinza) e Concluídas (verde, a concluída mais recente primeiro).
  Cada coluna tem largura mínima; o quadro rola para a direita e o topo da
  página e os filtros ficam parados. Arrastar para "Sem vencimento" tira o
  plano (só em tarefa sem vencimento).
- **Recorrência copia a última**: a nova ocorrência é cópia da mais recente da
  série (a que foi concluída), com título, descrição, responsáveis,
  checklists e pessoas vinculadas aos itens — não mais da primeira.
- **Tarefa modelo** (migração 011): só **administradores e GESTORES GERAL**
  (perfil que enxerga todos os setores) criam, editam, excluem e transformam
  modelos — pela aba **Gerenciar modelos** (lista com busca, "+ Novo modelo",
  Editar/Usar/Excluir), pelo "Salvar como tarefa modelo" no rodapé do Criar
  tarefa (só aparece para eles) ou por "Transformar em modelo" no detalhe de
  uma tarefa (muda a PRÓPRIA tarefa: sai o vencimento e o plano; "Voltar a
  ser tarefa normal" desfaz). Os demais só veem e usam: a API devolve 403 em
  qualquer alteração de modelo (título, descrição, checklist, pessoas,
  anexos, mensagens), exceto abrir. Todos usam os modelos no Criar tarefa:
  bloco fixo "Usar um modelo" com busca e 6 linhas visíveis (o resto rola);
  clicar preenche o formulário. O modelo continua na tela de quem criou e
  dos responsáveis (quadro: coluna Sem vencimento, selo "Modelo"), mas não
  conta como pendente, não entra na Consulta nem nos alertas e não tem
  atendimento. Tarefa de recorrência ativa precisa parar a recorrência
  antes. API: GET /api/tarefas/modelos (lista + pode_gerenciar).
- **Caixa de entrada**: colunas "Prazo/Lembrete" (as mesmas etiquetas do
  quadro: Venceu em, Vence hoje, Plano, Lembrete) e "Conclusão". Ordem
  padrão: urgentes abertas, atrasadas, de hoje (vencimento, plano ou
  lembrete), depois a data mais próxima; concluídas da mais recente para a
  mais antiga. Clicar no cabeçalho continua ordenando por coluna.
- **Consulta**: "Buscar" vem primeiro; novo filtro "Autor" (quem emitiu) e
  coluna "Data de conclusão" (ordenável).
- **Checklists com rolagem própria**: a coluna da direita termina junto com a
  da esquerda; se as checklists passarem disso, ganham barra de rolagem só
  nelas (mínimo de 260px). Marcar um item mantém a posição da rolagem.
- **Itens de checklist longos**: o texto quebra linha dentro da coluna (sem
  barra de rolagem lateral na janela) e links http(s) viram clicáveis (abrem
  em outra aba, sem marcar o item).
- **Editar item do checklist**: o lápis (quem criou a tarefa ou o item)
  troca o texto ali mesmo. Enter salva, Esc cancela. Fica no histórico o
  texto antigo e o novo.
- **Recorrência diária por dias da semana**: em "Todo dia" marque os dias
  (atalho "Só dias úteis"). Ex.: seg a sex pula sábado e domingo.
- **Print na resposta**: Ctrl+V na caixa de resposta sobe a imagem e ela
  aparece dentro da mensagem, sem entrar na lista de anexos.
- **Quadro "Atribuídas a mim"**: do tamanho da tela; cada coluna rola por dentro.
- **Endereço dos anexos**: cada anexo abre por um código aleatório de 24
  letras e números (`/api/anexos/ZcNQ4w_DS1V5...`), não pelo número. Mesmo com
  o código, só abre para quem pode ver a tarefa.
- **Print na descrição**: Ctrl+V de uma imagem no campo Descrição (criar
  tarefa) vira anexo e deixa a marca [imagem: print-1.png] no texto; o detalhe
  mostra a imagem no lugar da marca (clique abre em tamanho real).
- **Encaminhar**: a atribuição antiga vira ENCAMINHADA e o novo responsável
  pode ser qualquer colaborador ativo (lista agrupada por setor). Se for de
  outro setor, a tarefa ganha um destino desse setor.
- **Aviso de reunião** (migração 012, services/lembrete-reuniao.js): 5 min
  antes de uma reunião AGENDADA, o responsável e os participantes recebem um
  aviso na tela com 3 bipes (e no sino / Windows). Sai uma vez por horário
  (coluna lembrete_inicio_em); se a reunião mudar de horário, avisa de novo.
  Com várias abas abertas, os bipes tocam uma vez só.
- **Criar tarefa — responsáveis**: escolhe os colaboradores numa lista com
  busca (o mesmo seletor do Agendar reunião, public/js/seletor-pessoas.js).
  Não há mais setor/assunto na criação: o navegador manda
  `responsaveis: [ids]` e o servidor cria um destino por setor dos escolhidos
  (assunto "Geral"); só colaboradores ativos. O formato antigo (`destinos`)
  continua aceito pela API. Lista: GET /api/tarefas/pessoas.
- **Consulta (painel estilo Power BI)**: indicadores no topo; gráfico de
  criadas × concluídas (por dia, ou por semana acima de 62 dias); situação;
  rankings por setor e por responsável — clicar num gráfico filtra a página
  (clicar de novo tira); tabela no fim. Dados: GET /api/consulta/painel (mesmos
  filtros e escopo da lista). Cores validadas para daltonismo nos dois temas
  (public/css/painel-bi.css). A exportação CSV protege contra fórmulas do
  Excel em textos que começam com = + - @.
- **Segurança**: CSP em todas as páginas (só recursos do próprio site),
  Permissions-Policy, JSON malformado responde 400 (antes 500).
- **Manutenções** (migração 014, só administradores): aba com ícone de cone
  para agendar uma janela (início e término; até 72 h; sem sobrepor outra).
  Ao agendar, todos os usuários ativos recebem o aviso (sino/Windows), de
  novo 15 min antes, e uma faixa no topo aparece nos 3 dias anteriores. No
  período, a API responde 503 (codigo MANUTENCAO) para quem não é
  administrador e a tela mostra o robô ferreiro martelando o PC ("Lembre-se:
  manutenções são necessárias"); quando termina, a tela recarrega sozinha.
  O administrador pode "Entrar mesmo assim", cancelar uma agendada ou
  "Encerrar agora". A lista fica como histórico de manutenções e melhorias.
  Arquivos: server/routes/manutencoes.js, server/services/manutencao.js,
  public/js/manutencao.js (faixa, tela e robô), public/js/manutencoes.js
  (aba), public/css/manutencao.css.
- **@TODOS na conversa**: escrever @TODOS (é a 1ª opção ao digitar @)
  avisa, como menção, todos os vinculados à tarefa: quem criou e os
  responsáveis (a fazer, em andamento ou concluída). Quem repassou, usuários
  inativos e gestores que só enxergam a tarefa ficam de fora.
- **Tornar urgente** (migração 013): no detalhe, botão ⋯ › "Tornar urgente"
  (quem criou ou o admin; tarefa em aberto, normal, sem recorrência ativa).
  Tira o vencimento, avisa os responsáveis com o alerta de urgente e reinicia
  os prazos da urgência a partir desse momento (tarefas.urgente_desde: o
  alerta ao gestor de 2 min e os 5 min após abrir contam daí). Motivo
  opcional, fica no histórico. Para voltar a normal, basta colocar um
  vencimento.
- **Vencimento no fim de semana**: ao criar tarefa com vencimento num sábado
  ou domingo, pede confirmação (voltar e trocar, manter, ou mudar para a
  segunda-feira seguinte).
- **Sem assuntos** (dez/2026): o assunto saiu de todas as telas. Cartões,
  caixa de entrada, Urgentes, Início e detalhe mostram o setor; a subaba
  "Responsáveis por assunto" saiu da Administração. As tabelas de assuntos
  continuam no banco (tarefas antigas e modelos antigos seguem funcionando).
- **Quadro — Concluídas**: mostra as concluídas dos últimos 15 dias.
- **Auditoria** (migração 015, Administração > Auditoria): grava quem
  cadastrou/editou/ativou/desativou usuários, empresas, setores e perfis,
  quem redefiniu senha, desconectou alguém, agendou/editou/cancelou/concluiu
  manutenção, além de cada login e cada tentativa de login que falhou (com IP).
  Só grava o que deu certo (resposta < 400). Campos com "senha", "token" ou
  "hash" no nome aparecem como (oculto). Busca e período no topo; 100 por vez.
- **Desconectar de todos os aparelhos**: Administração > Usuários, botão
  "Desconectar". Apaga as sessões abertas da pessoa (tabela help001.session),
  então ela precisa entrar de novo em todo computador/celular. No próprio
  usuário, mantém a sessão do navegador em uso.
- **Consulta — prazos**: além do que já havia, mostra "1ª resposta (mediana)"
  (tempo até a 1ª mensagem ou ação de alguém que não criou a tarefa; só abrir
  não conta; tarefas que o criador passou só para si ficam de fora), "No prazo
  por setor" e "No prazo por responsável" (concluídas até o vencimento; por
  responsável vale a data em que ELE concluiu; o subtítulo traz o % geral) e
  "Mais replanejadas" (3 ou mais mudanças de plano/prazo no histórico; clique
  abre a tarefa).
- **Novidades** (migração 016): depois que uma manutenção com descrição
  termina, cada usuário vê uma vez a janela "Novidades" com o título e o
  texto (linhas começando com "-" viram lista). Vale para manutenções
  concluídas nos últimos 30 dias; "Entendi" grava em
  usuarios.novidades_vista_id.
- **E-mail do usuário**: o cadastro já tem o campo E-mail (opcional, único).
  O resumo diário por e-mail depende dos dados do servidor de e-mail (SMTP).
- **Detalhe — cabeçalho**: selos, botões e fechar ficam na 1ª linha; o
  título fica sozinho na 2ª linha, com a largura toda.
- **Tarefas modelo fora das listas**: não aparecem no Quadro nem nos filtros
  comuns da Caixa de entrada. Aparecem só no Criar tarefa (Usar modelo), no
  filtro "Modelos" da Caixa e em Gerenciar modelos.
- **Treinamentos** (migração 017, botão "Treinamentos" no topo, ao lado do
  sino): galeria no estilo do YouTube com busca, categorias, "Não vistos" e
  a marca "Visto". Todos assistem; gestores, GESTORES GERAL e administradores
  publicam ("+ Publicar"), editam e removem. Aceita vídeo (MP4, WebM, MOV),
  PDF, apresentação (PPTX, PPT, ODP — só baixar; para ver na tela, salve
  como PDF) e imagem, até 1 GB. Ao escolher o arquivo, o navegador de quem
  publica lê a duração do vídeo ou as páginas do PDF e gera a capa (quadro do
  vídeo ou 1ª página do PDF, com o pdf.js em public/vendor/pdfjs, licença
  Apache-2.0); dá para trocar por uma imagem própria. O vídeo toca com
  avançar/voltar (o servidor responde por partes) e o PDF abre na própria
  tela. Os arquivos ficam em server/uploads/treinamentos/ com nome
  aleatório e abrem por um código; remover apaga o arquivo do disco.
  Publicar, editar e remover entram na Auditoria. O primeiro item é sempre o
  **Guia completo do Helpdesk ANR** (13 capítulos, passo a passo de todas as
  telas); o texto fica em public/js/tutorial-sistema.js.
  - **IIS**: o web.config (scripts\windows\iis) agora aceita envios de até
    ~1 GB. O Node aceita envios de até 1 hora.
- **Checklist — nome do grupo**: quebra em várias linhas em vez de cortar
  com "...".
- **Detalhe — Conversa e Histórico em abas**: a aba Conversa tem só as
  respostas e a caixa de resposta; a aba Histórico tem os eventos (criou,
  encaminhou, mudou prazo...). Cada aba mostra quantos itens tem, e a aba
  escolhida continua aberta quando a tarefa atualiza.
- **Recorrência**: a tarefa criada é a 1ª ocorrência. "Na data" cria a
  próxima no dia certo (se o servidor ficou desligado, cria só a mais recente);
  "ao concluir" cria assim que a anterior é concluída.

## Regras do código

- Montar HTML com `elemento()`/`textContent`; `innerHTML` só com texto fixo.
- Toda consulta SQL com parâmetros (`$1`, `$2`…), nunca concatenando valores.
- Escritas com várias tabelas sempre em transação.
- Nunca editar um arquivo de `sql/migracoes/` que já rodou; criar um novo.
