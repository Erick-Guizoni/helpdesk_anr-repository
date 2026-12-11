@echo off
rem ============================================================
rem  Helpdesk ANR - libera os avisos do Windows (notificacoes no
rem  canto da tela, como no WhatsApp Web) neste computador.
rem
rem  O helpdesk abre em http (sem cadeado). O Chrome e o Edge so
rem  mostram avisos em sites https, entao este script grava uma
rem  politica dizendo que o endereco do helpdesk e confiavel.
rem  Depois de rodar, FECHE e abra o navegador de novo.
rem
rem  Rode uma vez em cada computador. Pede permissao de administrador.
rem  (Na rede com dominio, da para fazer o mesmo por GPO.)
rem ============================================================
set "ENDERECOS=http://helpdesk-anr.com.br,http://helpdesk-anr.com,http://192.168.0.223,http://192.168.0.223:3000"

net session >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$enderecos = $env:ENDERECOS -split ',';" ^
  "foreach ($chave in 'HKLM:\SOFTWARE\Policies\Google\Chrome\OverrideSecurityRestrictionsOnInsecureOrigin','HKLM:\SOFTWARE\Policies\Microsoft\Edge\OverrideSecurityRestrictionsOnInsecureOrigin') {" ^
  "  if (-not (Test-Path $chave)) { New-Item -Path $chave -Force | Out-Null }" ^
  "  $item = Get-Item -Path $chave;" ^
  "  $atuais = @($item.GetValueNames() | ForEach-Object { $item.GetValue($_) });" ^
  "  $n = 1; while ($item.GetValueNames() -contains [string]$n) { $n++ }" ^
  "  foreach ($e in $enderecos) { if ($atuais -notcontains $e) { New-ItemProperty -Path $chave -Name ([string]$n) -Value $e -PropertyType String -Force | Out-Null; $n++ } }" ^
  "  Write-Host ('OK: ' + $chave) }"
if errorlevel 1 (
  echo Nao foi possivel gravar a politica.
  pause
  exit /b 1
)
echo.
echo Pronto. Feche TODAS as janelas do Chrome/Edge e abra de novo.
echo No helpdesk, clique no sino e em "Receber avisos no Windows".
echo.
pause
