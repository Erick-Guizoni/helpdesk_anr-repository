# Configura o IIS como "porta de entrada" do Helpdesk ANR:
#   http://helpdesk-anr.com.br  ->  IIS (porta 80)  ->  Node (127.0.0.1:3000)
# O que ja roda no IIS continua igual: o site novo so responde a esse nome.
#
# Requer, instalados antes no IIS:
#   - URL Rewrite 2.1
#   - Application Request Routing (ARR) 3.0
# Rode como administrador:  powershell -ExecutionPolicy Bypass -File configurar-iis.ps1
param(
  [string]$Nome = 'helpdesk-anr.com.br',
  [int]$PortaNode = 3000
)
$ErrorActionPreference = 'Stop'

$appcmd = "$env:windir\System32\inetsrv\appcmd.exe"
$pasta  = Split-Path -Parent $MyInvocation.MyCommand.Path   # contem o web.config
$site   = 'Helpdesk ANR'
$pool   = 'HelpdeskANR'

function Falhar($texto) { Write-Host $texto -ForegroundColor Red; exit 1 }

# --- 1. Administrador e modulos ---------------------------------------------
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Falhar 'Abra o PowerShell como administrador.' }
if (-not (Test-Path $appcmd)) { Falhar 'IIS nao encontrado neste servidor.' }
# Os modulos instalados aparecem na lista de modulos globais do IIS.
$modulos = (& $appcmd list config -section:system.webServer/globalModules) -join "`n"
if ($modulos -notmatch 'rewrite\.dll') {
  Falhar 'Falta instalar o modulo "URL Rewrite" do IIS. Instale e rode de novo.'
}
if ($modulos -notmatch 'requestRouter\.dll') {
  Falhar 'Falta instalar o "Application Request Routing" (ARR) do IIS. Instale e rode de novo (e feche/abra o PowerShell).'
}

# --- 2. Proxy do ARR ---------------------------------------------------------
# preserveHostHeader: o helpdesk recebe o nome que a pessoa digitou (o sistema
#   confere esse nome para bloquear requisicoes de outros sites).
# responseBufferLimit 0: avisos em tempo real chegam na hora.
# includePortInXForwardedFor false: o IP de quem acessa chega limpo.
& $appcmd set config -section:system.webServer/proxy /enabled:"True" /preserveHostHeader:"True" `
  /reverseRewriteHostInResponseHeaders:"False" /timeout:"01:00:00" /commit:apphost | Out-Null
if ($LASTEXITCODE -ne 0) { Falhar 'Nao foi possivel ligar o proxy do ARR.' }
Write-Host 'Proxy do ARR ligado.'

# Ajustes finos: se a versao do ARR nao tiver a opcao, so avisa e segue.
foreach ($opcao in @('/responseBufferLimit:"0"', '/includePortInXForwardedFor:"False"')) {
  & $appcmd set config -section:system.webServer/proxy $opcao /commit:apphost 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) { Write-Host "Aviso: opcao $opcao nao aplicada (seguindo sem ela)." -ForegroundColor Yellow }
}

# --- 3. Encaminhamento para a porta do Node ---------------------------------
$config = Join-Path $pasta 'web.config'
if (-not (Test-Path $config)) { Falhar "web.config nao encontrado em $pasta" }
(Get-Content -LiteralPath $config -Raw) -replace '127\.0\.0\.1:\d+', "127.0.0.1:$PortaNode" |
  Set-Content -LiteralPath $config -Encoding ASCII

# --- 4. Pool e site ----------------------------------------------------------
& $appcmd list apppool $pool | Out-Null
if ($LASTEXITCODE -ne 0) {
  & $appcmd add apppool /name:$pool /managedRuntimeVersion:"" | Out-Null
  Write-Host "Pool de aplicativos criado: $pool"
}

& $appcmd list site $site | Out-Null
if ($LASTEXITCODE -ne 0) {
  & $appcmd add site /name:$site /physicalPath:$pasta /bindings:"http/*:80:$Nome" | Out-Null
  if ($LASTEXITCODE -ne 0) { Falhar "Nao foi possivel criar o site. Ja existe outro site com o nome $Nome na porta 80?" }
  Write-Host "Site criado: $site (http://$Nome)"
} else {
  & $appcmd set site $site /bindings:"http/*:80:$Nome" | Out-Null
  & $appcmd set vdir "$site/" /physicalPath:$pasta | Out-Null
  Write-Host "Site atualizado: $site (http://$Nome)"
}
& $appcmd set app "$site/" /applicationPool:$pool | Out-Null
& $appcmd start site $site | Out-Null

Write-Host ''
Write-Host "Pronto. Depois de ajustar o .env e reiniciar o helpdesk, abra:  http://$Nome" -ForegroundColor Green
