// Guia do Helpdesk ANR: o passo a passo que aparece fixo em primeiro lugar
// na aba Treinamentos. Para mudar o texto, edite as seções abaixo.
// "para" diz quem usa: 'Todos', 'Gestores' ou 'Administradores'.

export const GUIA_TITULO = 'Guia completo do Helpdesk ANR';
export const GUIA_DESCRICAO =
  'Passo a passo de todas as telas do helpdesk: criar e atender tarefas, quadro, ' +
  'caixa de entrada, urgentes, reuniões, notificações, consulta, modelos e administração.';

export const GUIA = [
  {
    id: 'inicio',
    titulo: 'Primeiros passos',
    para: 'Todos',
    resumo: 'Entrar, conhecer o topo da tela e deixar os avisos funcionando.',
    passos: [
      ['Entrar', 'Abra http://helpdesk-anr.com.br (na rede da empresa ou na VPN) e entre com seu usuário e senha. No primeiro acesso o sistema pede para trocar a senha (8 a 72 caracteres). Você continua conectado mesmo fechando o navegador.'],
      ['Conhecer o topo', 'No alto ficam seu nome e setor, o sino de notificações, o botão Treinamentos, o botão de tema (claro ou escuro) e Sair. Logo abaixo ficam as abas: Criar tarefa, Atribuídas a mim, Caixa de entrada, Urgentes, Reuniões e, conforme o seu perfil, Consulta, Gerenciar modelos, Manutenções e Administração.'],
      ['Ativar o som', 'O navegador só toca som depois de um clique na página. Se aparecer o botão "Ativar som" no topo, clique nele: é ele que libera os bipes de tarefas urgentes e reuniões.'],
      ['Receber avisos no Windows', 'Clique no sino e ligue "Receber avisos no Windows". Assim, com o helpdesk aberto em segundo plano, cada novidade aparece no canto da tela, como no WhatsApp Web. Use o botão "Testar" para conferir. Se aparecer bloqueado, peça à TI para liberar o computador.'],
      ['Atualizar', 'O botão "Atualizar", no fim da barra de abas, recarrega a tela aberta, os contadores e o sino sem recarregar a página inteira.']
    ],
    dicas: [
      'Use uma conta por navegador. Para usar duas contas ao mesmo tempo, abra uma janela anônima.',
      'Às 17:00 (segunda a sexta) aparece o aviso de fim de expediente com o total de tarefas em aberto.'
    ]
  },
  {
    id: 'criar',
    titulo: 'Criar uma tarefa',
    para: 'Todos',
    resumo: 'Abrir um chamado para uma ou mais pessoas, de qualquer setor.',
    passos: [
      ['Abrir o formulário', 'Clique em "Criar tarefa" (botão vermelho à esquerda). Leia o aviso "seja objetivo e o mais específico possível" e clique em Entendi.'],
      ['Usar um modelo (opcional)', 'Se for um pedido que se repete (ex.: formatar notebook), clique em "Usar modelo", procure pelo nome e clique: o formulário já vem preenchido com título, descrição, responsáveis e checklists.'],
      ['Título', 'Escreva um título curto que diga o que precisa ser feito. Ex.: "Emp 007 - Configurar celular do Edeson".'],
      ['Descrição', 'Explique o pedido. Use os botões N / I / S (ou Ctrl+B, Ctrl+I, Ctrl+U) para negrito, itálico e sublinhado e a carinha para emojis. Para colar um print, use Ctrl+V direto no campo.'],
      ['Responsáveis', 'No campo de colaboradores, digite o nome e escolha uma ou mais pessoas, de qualquer setor. Todas recebem a tarefa e um aviso.'],
      ['Prioridade e vencimento', 'Deixe Normal ou marque Urgente (só para o que não pode esperar: quem recebe ouve um bipe na hora). Coloque o vencimento, se houver. Se cair num sábado ou domingo, o sistema pergunta se quer manter ou passar para segunda.'],
      ['Checklist, anexos e recorrência (opcionais)', 'Adicione itens de checklist (pode criar mais de uma checklist com nome), anexe arquivos de até 25 MB e, se a tarefa se repete, configure a recorrência (todo dia, semana, mês...).'],
      ['Criar', 'Clique em Criar tarefa. Ela aparece na sua Caixa de entrada (aba Enviadas) e na tela de quem recebeu.']
    ],
    dicas: [
      'Para reaproveitar uma tarefa antiga, abra-a e use "Copiar tarefa": o formulário vem preenchido (sem anexos e sem recorrência).',
      'Tarefa urgente não tem vencimento: o prazo é atender logo.'
    ]
  },
  {
    id: 'quadro',
    titulo: 'Atribuídas a mim (quadro)',
    para: 'Todos',
    resumo: 'Suas tarefas organizadas por prazo, como um quadro de cartões.',
    passos: [
      ['Entender as colunas', 'Atrasadas (laranja), Hoje (amarelo), Amanhã (azul), Esta semana (roxo), Próximas, Sem vencimento (cinza) e Concluídas (verde, últimos 15 dias). Cada coluna rola por dentro.'],
      ['Filtrar', 'Use os botões de situação (Todas, Não iniciada, Em andamento, Concluída) e a busca para achar uma tarefa.'],
      ['Planejar arrastando', 'Arraste um cartão para outra coluna para planejar quando você vai fazer. O sistema pede um motivo, que fica no histórico. Isso muda só o SEU planejamento: o vencimento de quem criou continua o mesmo.'],
      ['Concluir arrastando', 'Arrastar para Concluídas finaliza a tarefa (pede a descrição do que foi feito). Arrastar de Concluídas para outra coluna reabre (pede o motivo).'],
      ['Abrir', 'Clique no cartão para abrir a tarefa completa.']
    ],
    dicas: [
      'A etiqueta roxa é um lembrete de checklist; no dia, a tarefa sobe para "Hoje".',
      'Quando você replanejou uma tarefa vencida, o cartão mostra "Venceu em dd/mm".'
    ]
  },
  {
    id: 'caixa',
    titulo: 'Caixa de entrada',
    para: 'Todos',
    resumo: 'Lista de tudo que você recebeu ou enviou, com filtros.',
    passos: [
      ['Recebidas ou Enviadas', 'No canto direito, escolha Recebidas (atribuídas a você) ou Enviadas (que você criou).'],
      ['Filtrar', 'À esquerda: Tudo, Em aberto, Atrasadas, Urgentes, Normais, Sem data, Concluídas, Canceladas e Modelos.'],
      ['Buscar e ordenar', 'Busque por título, autor ou #número. Clique no título de uma coluna para ordenar. A ordem padrão traz primeiro urgentes, atrasadas e as de hoje.'],
      ['Abrir', 'Clique na linha para abrir a tarefa.']
    ],
    dicas: ['O número ao lado de "Caixa de entrada" mostra quantas tarefas você tem em aberto.']
  },
  {
    id: 'atender',
    titulo: 'Atender uma tarefa',
    para: 'Todos',
    resumo: 'Do início do atendimento até a finalização.',
    passos: [
      ['Iniciar atendimento', 'Abra a tarefa e clique em "Iniciar atendimento" (botão azul). Quem criou passa a ver que você está trabalhando nela.'],
      ['Conversar', 'Na aba Conversa, escreva na caixa de resposta. Digite @ para mencionar alguém da tarefa (ou @TODOS para avisar todos). Ctrl+V cola um print dentro da mensagem.'],
      ['Ver o histórico', 'A aba Histórico mostra tudo o que aconteceu: quem criou, encaminhou, mudou prazo, concluiu...'],
      ['Marcar o checklist', 'Marque os itens conforme for fazendo. Itens com pessoas vinculadas só podem ser marcados por elas.'],
      ['Pedir mais prazo', 'Se não vai dar tempo, clique em "Solicitar" ao lado do vencimento, escolha a nova data e explique o motivo. Quem criou aceita ou recusa.'],
      ['Passar para outra pessoa', '"Encaminhar" passa a SUA parte para outro colaborador (você sai da tarefa). "+ Atribuir pessoas" inclui mais gente sem tirar ninguém.'],
      ['Finalizar', 'Clique em "Finalizar" e descreva o que foi feito (obrigatório). Se houver mais responsáveis, escolha "só a minha parte" ou "para todos".'],
      ['Reabrir', 'Se precisar voltar, use "Reabrir" no detalhe e informe o motivo.']
    ],
    dicas: [
      'Abrir a tarefa não marca as notificações como lidas: use o ✓ no sino.',
      'Se duas pessoas editarem a mesma coisa ao mesmo tempo, a segunda recebe um aviso em vez de apagar a alteração da primeira.'
    ]
  },
  {
    id: 'criador',
    titulo: 'Gerenciar uma tarefa que você criou',
    para: 'Todos',
    resumo: 'Ajustes que só quem criou (ou o administrador) pode fazer.',
    passos: [
      ['Editar título e descrição', 'Use o lápis ao lado do título e o "✎ Editar" do quadro Descrição. Tudo vai para o histórico.'],
      ['Mudar o vencimento', 'O ✎ ao lado do vencimento coloca, troca ou tira a data (pede motivo e avisa os responsáveis). Quando alguém pede mais prazo, aceite ou recuse na faixa amarela.'],
      ['Tornar urgente', 'No botão ⋯ do topo, "Tornar urgente" tira o vencimento e dispara o alerta para os responsáveis.'],
      ['Recorrência', '"↻ Tornar recorrente" ou "✎ Editar recorrência" muda a frequência, os dias e o término.'],
      ['Checklist', 'Arraste pela alça (⋮⋮) para reordenar, use o ícone de pessoa+ para vincular responsáveis a um item e o calendário para colocar um lembrete. O lápis renomeia a checklist.'],
      ['Remover pessoa ou cancelar', '"Remover" no quadro Responsáveis tira alguém da tarefa. "Cancelar tarefa" só aparece enquanto ninguém iniciou o atendimento.']
    ],
    dicas: []
  },
  {
    id: 'urgentes',
    titulo: 'Urgentes',
    para: 'Todos',
    resumo: 'Como funcionam os alertas de tarefa urgente.',
    passos: [
      ['Quando chega', 'Quem recebe uma urgente ouve um bipe forte na hora, e a tarefa aparece na aba Urgentes com o contador vermelho.'],
      ['Prazos', 'Se em 2 minutos ninguém resolver, o gestor do setor recebe um alerta. Depois de aberta, o responsável tem 5 minutos para atender; passou disso, o prazo fica excedido.'],
      ['O robô', 'Enquanto houver urgente sua sem atendimento, a cada 45 segundos um robô bate na tela para lembrar. Ele some sozinho e não atrapalha os cliques.']
    ],
    dicas: ['Use urgente só para o que realmente para o trabalho de alguém.']
  },
  {
    id: 'reunioes',
    titulo: 'Reuniões',
    para: 'Todos',
    resumo: 'Agendar reuniões e receber o lembrete.',
    passos: [
      ['Agendar', 'Na aba Reuniões, clique em "Agendar reunião", dê um nome, escolha data, horário, link (se for online), responsável e participantes.'],
      ['Lembrete', '5 minutos antes, o responsável e os participantes recebem um aviso na tela com 3 bipes.'],
      ['Editar', 'No detalhe da reunião, "✎ Editar reunião" muda qualquer informação. Quem entrou, saiu ou continua recebe o aviso certo, e as alterações ficam registradas.']
    ],
    dicas: []
  },
  {
    id: 'notificacoes',
    titulo: 'Notificações (sino)',
    para: 'Todos',
    resumo: 'Tudo o que acontece com você fica guardado no sino.',
    passos: [
      ['Ver', 'Clique no sino. A aba Pendentes mostra o que você ainda não leu; Lidas, o que já viu.'],
      ['Marcar como lida', 'Use o ✓ de cada notificação ou "Marcar todas como lidas".'],
      ['Abrir', 'Clique na notificação para abrir a tarefa ou reunião.']
    ],
    dicas: ['Notificações lidas há mais de 90 dias são apagadas.']
  },
  {
    id: 'treinamentos',
    titulo: 'Treinamentos',
    para: 'Todos',
    resumo: 'Assistir aos materiais e, para gestores, publicar novos.',
    passos: [
      ['Assistir', 'Clique em "Treinamentos" no topo. Use a busca ou as categorias e clique num card para abrir o vídeo, PDF ou apresentação. O que você já abriu ganha a marca "Visto".'],
      ['Publicar (gestores e administradores)', 'Clique em "+ Publicar", escolha o arquivo (vídeo MP4/WebM/MOV, PDF, PowerPoint ou imagem, até 1 GB), dê título, categoria e descrição e clique em Publicar. A capa é gerada sozinha; se quiser, envie uma imagem de capa.'],
      ['Editar ou remover', 'No treinamento aberto, use Editar (muda textos, arquivo ou capa) ou Remover.']
    ],
    dicas: ['Apresentações em PowerPoint só podem ser baixadas. Para assistir direto na tela, salve a apresentação como PDF antes de publicar.']
  },
  {
    id: 'consulta',
    titulo: 'Consulta (painel)',
    para: 'Gestores',
    resumo: 'Indicadores e lista de tarefas dos setores que você acompanha.',
    passos: [
      ['Filtrar', 'Escolha período (De/Até), setor, responsável, autor, status e prioridade, ou use Buscar, e clique em Filtrar.'],
      ['Ler os indicadores', 'No topo: total, abertas, atrasadas, concluídas, tempo médio de resolução e 1ª resposta. Abaixo: criadas × concluídas, situação, rankings por setor e responsável e os blocos de prazo.'],
      ['Clicar para filtrar', 'Clique numa barra ou num nome para filtrar a página inteira por ele; clique de novo para tirar.'],
      ['Exportar', 'Clique em "Exportar para Excel (CSV)" para levar a lista filtrada para o Excel.']
    ],
    dicas: ['"Mais replanejadas" mostra tarefas cujo plano ou prazo mudou 3 vezes ou mais: vale conversar com o responsável.']
  },
  {
    id: 'modelos',
    titulo: 'Gerenciar modelos',
    para: 'Gestores',
    resumo: 'Tarefas prontas para reaproveitar (administradores e gestores gerais).',
    passos: [
      ['Criar', 'Na aba Gerenciar modelos, clique em "+ Novo modelo", ou use "Salvar como tarefa modelo" no Criar tarefa, ou "Transformar em modelo" numa tarefa existente.'],
      ['Usar', 'Todos usam os modelos pelo botão "Usar modelo" do Criar tarefa.'],
      ['Editar ou excluir', 'Na lista de modelos, use Editar ou Excluir.']
    ],
    dicas: ['Modelos não aparecem no quadro nem nas listas comuns: só no Criar tarefa, no filtro Modelos e nesta aba.']
  },
  {
    id: 'admin',
    titulo: 'Administração e manutenções',
    para: 'Administradores',
    resumo: 'Cadastros, perfis, auditoria e janelas de manutenção.',
    passos: [
      ['Usuários', 'Cadastre, edite, ative ou desative pessoas. "Resetar senha" gera uma senha temporária; "Desconectar" tira a pessoa de todos os aparelhos.'],
      ['Empresas, setores e perfis', 'Mantenha as filiais, os setores (o setor novo já recebe tarefas quando tiver colaboradores) e os perfis de acesso.'],
      ['Auditoria', 'Veja quem fez o quê na administração, além de logins e tentativas que falharam.'],
      ['Manutenções', 'Na aba Manutenções, agende início e término. Todos são avisados; durante a janela só administradores usam o sistema. A descrição vira a janela "Novidades" que cada usuário vê uma vez depois.']
    ],
    dicas: ['Escreva a descrição da manutenção com linhas começando por "-": elas viram uma lista nas Novidades.']
  }
];
