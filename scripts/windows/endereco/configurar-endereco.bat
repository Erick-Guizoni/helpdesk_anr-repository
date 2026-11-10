@echo off
rem ============================================================
rem  Helpdesk ANR - faz este computador abrir o helpdesk pelo nome
rem  http://helpdesk-anr.com.br  em vez de  http://192.168.0.223:3000
rem
rem  Use SO se a rede nao tiver um servidor DNS onde cadastrar o nome
rem  (com DNS, cadastre la uma vez e nao precisa rodar isto em cada PC).
rem  Rode uma vez em cada computador. Pede permissao de administrador.
rem ============================================================
set "NOME=helpdesk-anr.com.br"
set "IP=192.168.0.223"
set "HOSTS=%SystemRoot%\System32\drivers\etc\hosts"

rem Pede permissao de administrador se ainda nao tiver.
net session >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

rem Tira linhas antigas com o mesmo nome e grava a nova.
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$h = $env:HOSTS; $linhas = Get-Content -LiteralPath $h | Where-Object { $_ -notmatch '\s%NOME%(\s|$)' };" ^
  "$linhas += '%IP%    %NOME%    # Helpdesk ANR';" ^
  "Set-Content -LiteralPath $h -Value $linhas -Encoding ASCII"
if errorlevel 1 (
  echo Nao foi possivel alterar o arquivo hosts.
  pause
  exit /b 1
)
ipconfig /flushdns >nul
echo.
echo Pronto. Abra no navegador:  http://%NOME%
echo.
pause
