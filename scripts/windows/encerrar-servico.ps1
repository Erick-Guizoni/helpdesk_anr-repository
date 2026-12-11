# Helpdesk ANR - encerra o servidor
# Executar pelo encerrar-servico.bat (ele pede permissao de administrador).
#
# Para a tarefa "Helpdesk ANR - Servidor", encerra o Node que roda o
# server\index.js desta pasta e confere se o site parou de responder.
# Nao remove nada: para voltar, rode o reiniciar-servico.bat. A tarefa
# continua instalada, entao o Helpdesk tambem volta sozinho quando o
# computador reiniciar (para tirar de vez: remover-servico.bat).

$ErrorActionPreference = 'Stop'
$raiz = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$nomeServidor = 'Helpdesk ANR - Servidor'

function Titulo($texto) { Write-Host ''; Write-Host "== $texto ==" -ForegroundColor Cyan }

try {
  $principalAtual = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  if (-not $principalAtual.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Execute pelo encerrar-servico.bat e aceite o pedido de administrador.'
  }

  # Endereco para conferir no fim (HOST e PORT do .env).
  $porta = 3000
  $hostServidor = '127.0.0.1'
  $arquivoEnv = Join-Path $raiz '.env'
  if (Test-Path -LiteralPath $arquivoEnv) {
    foreach ($linha in Get-Content -LiteralPath $arquivoEnv) {
      if ($linha -match '^\s*PORT\s*=\s*"?(\d+)"?\s*$') { $porta = [int]$Matches[1] }
      if ($linha -match '^\s*HOST\s*=\s*"?([^"\s]+)"?\s*$') { $hostServidor = $Matches[1] }
    }
  }
  if ($hostServidor -eq '0.0.0.0') { $hostServidor = '127.0.0.1' }

  Titulo 'Parando o Helpdesk'
  $tarefa = Get-ScheduledTask -TaskName $nomeServidor -ErrorAction SilentlyContinue
  if ($tarefa) {
    Stop-ScheduledTask -TaskName $nomeServidor -ErrorAction SilentlyContinue
    Write-Host "Tarefa '$nomeServidor' parada."
  } else {
    Write-Host "A tarefa '$nomeServidor' nao existe (servico nao instalado)." -ForegroundColor Yellow
  }

  $indexJs = Join-Path $raiz 'server\index.js'
  $processos = Get-CimInstance Win32_Process -Filter "name='node.exe'" |
    Where-Object { $_.CommandLine -and $_.CommandLine -like "*$indexJs*" }
  if (-not $processos) {
    # Caminho relativo (tarefa iniciada dentro da pasta do projeto).
    $processos = Get-CimInstance Win32_Process -Filter "name='node.exe'" |
      Where-Object { $_.CommandLine -and $_.CommandLine -like '*server\index.js*' }
  }
  if (-not $processos) { Write-Host 'Nenhum Node do Helpdesk estava rodando.' }
  foreach ($p in $processos) {
    Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
    Write-Host "Encerrado o Node (processo $($p.ProcessId))."
  }
  Start-Sleep -Seconds 2

  Titulo 'Conferindo'
  $url = "http://${hostServidor}:$porta/login"
  $respondeu = $false
  try {
    $resposta = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 3
    if ($resposta.StatusCode -eq 200) { $respondeu = $true }
  } catch { }

  Write-Host ''
  if ($respondeu) {
    Write-Host "ATENCAO: ainda tem algo respondendo em $url." -ForegroundColor Red
    Write-Host 'Confira no Gerenciador de Tarefas se ha outro node.exe do Helpdesk aberto.'
  } else {
    Write-Host 'OK: Helpdesk encerrado (o site esta fora do ar).' -ForegroundColor Green
    Write-Host 'Para voltar: reiniciar-servico.bat'
  }
} catch {
  Write-Host ''
  Write-Host "ERRO: $($_.Exception.Message)" -ForegroundColor Red
}

Write-Host ''
Read-Host 'Pressione Enter para fechar'
