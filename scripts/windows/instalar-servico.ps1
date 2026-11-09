# Helpdesk ANR - instala o servidor como tarefa do Windows
# Executar pelo instalar-servico.bat (ele pede permissao de administrador).
#
# Cria duas tarefas no Agendador de Tarefas do Windows:
#   "Helpdesk ANR - Servidor"  sobe o Node quando o PC liga, mesmo sem ninguem
#                              logado, e reinicia sozinho se o processo cair.
#   "Helpdesk ANR - Backup"    roda o backup-banco.ps1 todo dia as 02:00.
#
# Para desfazer: remover-servico.bat

$ErrorActionPreference = 'Stop'
$raiz = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$nomeServidor = 'Helpdesk ANR - Servidor'
$nomeBackup = 'Helpdesk ANR - Backup'

function Titulo($texto) { Write-Host ''; Write-Host "== $texto ==" -ForegroundColor Cyan }

try {
  # --- Conferencias --------------------------------------------------------
  Titulo 'Conferindo o ambiente'

  $principalAtual = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  if (-not $principalAtual.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Execute pelo instalar-servico.bat e aceite o pedido de administrador.'
  }

  $comandoNode = Get-Command node -ErrorAction SilentlyContinue
  if (-not $comandoNode) { throw 'Node.js nao encontrado no PATH.' }
  $node = $comandoNode.Source
  if ($node -like "$env:USERPROFILE*") {
    Write-Host "Aviso: o Node esta na pasta do usuario ($node)." -ForegroundColor Yellow
    Write-Host 'A tarefa roda como SYSTEM; se nao subir, instale o Node para todos os usuarios.' -ForegroundColor Yellow
  }
  Write-Host "Node: $node"

  $arquivoEnv = Join-Path $raiz '.env'
  if (-not (Test-Path -LiteralPath $arquivoEnv)) { throw "Arquivo .env nao encontrado em $raiz" }
  $envVars = @{}
  foreach ($linha in Get-Content -LiteralPath $arquivoEnv) {
    if ($linha -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$') {
      $envVars[$Matches[1]] = $Matches[2].Trim().Trim('"').Trim("'")
    }
  }
  $porta = if ($envVars['PORT']) { [int]$envVars['PORT'] } else { 3000 }
  $hostServidor = if ($envVars['HOST']) { $envVars['HOST'] } else { '127.0.0.1' }

  # Reinstalacao: para a versao anterior antes de conferir a porta.
  if (Get-ScheduledTask -TaskName $nomeServidor -ErrorAction SilentlyContinue) {
    Write-Host 'Parando a instalacao anterior...'
    Stop-ScheduledTask -TaskName $nomeServidor -ErrorAction SilentlyContinue
    Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
      Where-Object { $_.CommandLine -like '*server\index.js*' } |
      ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
    Start-Sleep -Seconds 2
  }

  $ocupada = Get-NetTCPConnection -LocalPort $porta -State Listen -ErrorAction SilentlyContinue
  if ($ocupada) {
    throw "A porta $porta ja esta em uso. Feche o 'npm run dev' (Ctrl+C) e rode de novo."
  }

  New-Item -ItemType Directory -Force -Path (Join-Path $raiz 'logs') | Out-Null

  # --- Tarefa do servidor --------------------------------------------------
  Titulo 'Criando a tarefa do servidor'

  $comandoServidor = "cd /d `"$raiz`" && `"$node`" server\index.js >> logs\servidor.log 2>&1"
  $acao = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c $comandoServidor" -WorkingDirectory $raiz
  # Dois gatilhos: ao ligar o PC, e uma conferencia a cada 5 minutos.
  # Como a tarefa nao roda duas copias (IgnoreNew), a conferencia so sobe
  # o servidor se ele tiver caido.
  $gatilhoInicio = New-ScheduledTaskTrigger -AtStartup
  $gatilhoVigia = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) `
    -RepetitionInterval (New-TimeSpan -Minutes 5)
  $gatilho = @($gatilhoInicio, $gatilhoVigia)
  $conta = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  $config = New-ScheduledTaskSettingsSet `
    -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -MultipleInstances IgnoreNew

  Register-ScheduledTask -TaskName $nomeServidor -Action $acao -Trigger $gatilho `
    -Principal $conta -Settings $config -Force `
    -Description 'Servidor do Helpdesk ANR (Node). Reinicia sozinho se cair.' | Out-Null
  Write-Host "Tarefa '$nomeServidor' criada."

  # --- Tarefa do backup ----------------------------------------------------
  Titulo 'Criando a tarefa do backup diario'

  $scriptBackup = Join-Path $PSScriptRoot 'backup-banco.ps1'
  $acaoBackup = New-ScheduledTaskAction -Execute 'powershell.exe' `
    -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$scriptBackup`"" -WorkingDirectory $raiz
  $gatilhoBackup = New-ScheduledTaskTrigger -Daily -At '02:00'
  $configBackup = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 2)

  Register-ScheduledTask -TaskName $nomeBackup -Action $acaoBackup -Trigger $gatilhoBackup `
    -Principal $conta -Settings $configBackup -Force `
    -Description 'Backup diario do banco e dos anexos do Helpdesk ANR.' | Out-Null
  Write-Host "Tarefa '$nomeBackup' criada (todo dia as 02:00; se o PC estiver desligado, roda ao ligar)."

  # --- Sobe agora e confere ------------------------------------------------
  Titulo 'Iniciando o servidor'
  Start-ScheduledTask -TaskName $nomeServidor

  $endereco = if ($porta -eq 80) { "http://$($hostServidor)/" } else { "http://$($hostServidor):$porta/" }
  $respondeu = $false
  for ($i = 0; $i -lt 15 -and -not $respondeu; $i++) {
    Start-Sleep -Seconds 1
    try {
      $resposta = Invoke-WebRequest -Uri $endereco -UseBasicParsing -TimeoutSec 2
      if ($resposta.StatusCode -eq 200) { $respondeu = $true }
    } catch { }
  }

  if ($respondeu) {
    Write-Host "Servidor no ar: $endereco" -ForegroundColor Green
  } else {
    Write-Host "O servidor nao respondeu em $endereco." -ForegroundColor Yellow
    Write-Host "Veja o arquivo logs\servidor.log para o motivo." -ForegroundColor Yellow
  }

  Titulo 'Pronto'
  Write-Host 'O servidor agora sobe sozinho quando o PC liga.'
  Write-Host 'Ver ou parar: Agendador de Tarefas > Biblioteca > Helpdesk ANR - Servidor'
  Write-Host 'Log do servidor: logs\servidor.log   Backups: backups\'
  exit 0
}
catch {
  Write-Host ''
  Write-Host "ERRO: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
