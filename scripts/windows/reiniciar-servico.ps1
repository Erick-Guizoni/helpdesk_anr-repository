# Helpdesk ANR - reinicia o servidor
# Executar pelo reiniciar-servico.bat (ele pede permissao de administrador).
#
# Para a tarefa "Helpdesk ANR - Servidor", encerra o Node que ficou rodando
# o server\index.js desta pasta, sobe de novo e confere se o site respondeu.
# Mostra as ultimas linhas do log (inclusive "Banco atualizado: ..." quando a
# atualizacao trouxe mudanca no banco).

$ErrorActionPreference = 'Stop'
$raiz = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$nomeServidor = 'Helpdesk ANR - Servidor'
$log = Join-Path $raiz 'logs\servidor.log'

function Titulo($texto) { Write-Host ''; Write-Host "== $texto ==" -ForegroundColor Cyan }

try {
  $principalAtual = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  if (-not $principalAtual.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Execute pelo reiniciar-servico.bat e aceite o pedido de administrador.'
  }

  $tarefa = Get-ScheduledTask -TaskName $nomeServidor -ErrorAction SilentlyContinue
  if (-not $tarefa) { throw "A tarefa '$nomeServidor' nao existe. Rode o instalar-servico.bat primeiro." }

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
  Stop-ScheduledTask -TaskName $nomeServidor -ErrorAction SilentlyContinue
  $indexJs = Join-Path $raiz 'server\index.js'
  $processos = Get-CimInstance Win32_Process -Filter "name='node.exe'" |
    Where-Object { $_.CommandLine -and $_.CommandLine -like "*$indexJs*" }
  if (-not $processos) {
    # Caminho relativo (tarefa iniciada dentro da pasta do projeto).
    $processos = Get-CimInstance Win32_Process -Filter "name='node.exe'" |
      Where-Object { $_.CommandLine -and $_.CommandLine -like '*server\index.js*' }
  }
  foreach ($p in $processos) {
    Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
    Write-Host "Encerrado o Node (processo $($p.ProcessId))."
  }
  Start-Sleep -Seconds 2

  Titulo 'Subindo de novo'
  Start-ScheduledTask -TaskName $nomeServidor
  $url = "http://${hostServidor}:$porta/login"
  $respondeu = $false
  for ($i = 0; $i -lt 30 -and -not $respondeu; $i++) {
    Start-Sleep -Seconds 1
    try {
      $resposta = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 3
      if ($resposta.StatusCode -eq 200) { $respondeu = $true }
    } catch { }
  }

  Titulo 'Ultimas linhas do log'
  if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log -Tail 5 }

  Write-Host ''
  if ($respondeu) {
    Write-Host "OK: Helpdesk reiniciado e respondendo em $url" -ForegroundColor Green
    Write-Host 'Nos computadores, aperte Ctrl+F5 se a atualizacao mudou telas.'
  } else {
    Write-Host "ATENCAO: o Helpdesk nao respondeu em $url depois de 30 segundos." -ForegroundColor Red
    Write-Host "Veja o log acima e o arquivo $log"
  }
} catch {
  Write-Host ''
  Write-Host "ERRO: $($_.Exception.Message)" -ForegroundColor Red
}

Write-Host ''
Read-Host 'Pressione Enter para fechar'
