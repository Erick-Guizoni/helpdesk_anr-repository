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
| Backup agora | `backup-agora.bat` |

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
    tarefas.js             criar, minhas, caixa, urgentes, detalhe, abrir,
                           planejamento, mensagens, checklist, encaminhar,
                           status, recorrência
    anexos.js              upload sem multer (até 25 MB) e download protegido
    reunioes.js            reuniões
    consulta.js            consulta de gestor/admin + CSV
    empresas.js            cadastro de empresas (admin)
    usuarios.js            cadastro de usuários e responsáveis por assunto (admin)
    painel.js              números da página inicial
    notificacoes.js        sino: últimas notificações e marcar como lidas
    setores.js             cadastro de setores (admin)
    eventos.js             conexão de avisos em tempo real (SSE)
  services/
    sse.js                 envia avisos para quem está com o app aberto
    urgencia.js            relógio: gestor avisado aos 2 min, prazo aos 5 min
    avisos.js              grava no sino e manda em tempo real
    recorrencia.js         cria as próximas ocorrências das tarefas recorrentes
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
  livre e já nasce com "Outros Assuntos"; só dá para desativar setor sem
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
- **Quem vê uma tarefa**: quem criou, quem recebeu (ou recebeu e repassou),
  o gestor do setor de algum destino, o administrador e perfis com "vê todos
  os setores".
- **Perfis** (Administração > Perfis): ADMINISTRADOR e GESTOR têm regras
  próprias. Os outros podem ter duas opções: "Vê todos os setores" (Consulta,
  Urgentes de todos os setores) e "Recebe de qualquer
  assunto" (aparece como responsável em todo setor/assunto, inclusive os só de
  gestores). O perfil GESTORES GERAL já vem com as duas.
- **Vários perfis por usuário**: no cadastro do usuário há o perfil principal
  e os "Perfis adicionais" (ex.: João = GESTOR + ADMINISTRADOR + GESTORES
  GERAL). A pessoa soma o que todos os perfis permitem: é administrador se
  algum perfil for ADMINISTRADOR, gestor do próprio setor se algum for GESTOR,
  e herda as opções dos perfis coringa.
- **Editar título**: o lápis ao lado do título aparece só para quem criou a
  tarefa (e o administrador). A troca vai para o histórico (de/para).
- **Atribuir pessoas**: no detalhe, "+ Atribuir pessoas" inclui gente de
  qualquer setor/assunto sem tirar ninguém (diferente do Encaminhar). Podem
  usar: responsáveis, quem criou, administrador e perfis que veem todos os
  setores. Vale para tarefa em aberto; as regras de quem pode receber são as
  mesmas da criação.
- **Finalizar com mais de um responsável**: pergunta "Finalizar só a minha
  parte" (os outros continuam) ou "Finalizar para todos" (as partes em aberto
  ficam concluídas, o histórico diz quem finalizou e os demais recebem aviso).
- **Print na descrição**: Ctrl+V de uma imagem no campo Descrição (criar
  tarefa) vira anexo e deixa a marca [imagem: print-1.png] no texto; o detalhe
  mostra a imagem no lugar da marca (clique abre em tamanho real).
- **Encaminhar**: a atribuição antiga vira ENCAMINHADA e o novo responsável
  precisa ser do mesmo setor e estar habilitado para o assunto.
- **Recorrência**: a tarefa criada é a 1ª ocorrência. "Na data" cria a
  próxima no dia certo (se o servidor ficou desligado, cria só a mais recente);
  "ao concluir" cria assim que a anterior é concluída.

## Regras do código

- Montar HTML com `elemento()`/`textContent`; `innerHTML` só com texto fixo.
- Toda consulta SQL com parâmetros (`$1`, `$2`…), nunca concatenando valores.
- Escritas com várias tabelas sempre em transação.
- Nunca editar um arquivo de `sql/migracoes/` que já rodou; criar um novo.
