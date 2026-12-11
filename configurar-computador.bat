@echo off
rem ============================================================
rem  Helpdesk ANR - configura ESTE computador (rode uma vez em cada PC)
rem
rem   1. Endereco: faz  http://helpdesk-anr.com.br  abrir o helpdesk
rem      (grava no arquivo hosts apontando para o servidor).
rem   2. Avisos do Windows: libera no Chrome e no Edge as notificacoes
rem      no canto da tela, como no WhatsApp Web.
rem   3. Som: deixa o helpdesk tocar os bipes (urgencias, aviso de
rem      reuniao 5 min antes) mesmo sem clicar na pagina antes.
rem
rem  Pede permissao de administrador. Depois, feche e abra o navegador.
rem ============================================================
set "NOME=helpdesk-anr.com.br"
set "IP=192.168.0.223"
set "SITES=http://helpdesk-anr.com.br,[*.]helpdesk-anr.com.br,http://192.168.0.223,http://192.168.0.223:3000"
set "ENDERECOS=http://helpdesk-anr.com.br,http://helpdesk-anr.com,http://192.168.0.223,http://192.168.0.223:3000"
set "HOSTS=%SystemRoot%\System32\drivers\etc\hosts"

rem Pede permissao de administrador se ainda nao tiver.
net session >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

echo.
echo [1/3] Endereco %NOME% -^> %IP%
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$h = $env:HOSTS; $nome = [regex]::Escape($env:NOME);" ^
  "$linhas = @(Get-Content -LiteralPath $h | Where-Object { $_ -notmatch ('\s' + $nome + '(\s|$)') });" ^
  "$linhas += ($env:IP + '    ' + $env:NOME + '    # Helpdesk ANR');" ^
  "Set-Content -LiteralPath $h -Value $linhas -Encoding ASCII"
if errorlevel 1 (
  echo    ERRO: nao foi possivel alterar o arquivo hosts.
  echo    Verifique se o antivirus nao esta bloqueando e rode de novo.
  set "FALHOU=1"
) else (
  ipconfig /flushdns >nul
  echo    OK
)

echo.
echo [2/3] Avisos do Windows no Chrome e no Edge
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$enderecos = $env:ENDERECOS -split ',';" ^
  "foreach ($chave in 'HKLM:\SOFTWARE\Policies\Google\Chrome\OverrideSecurityRestrictionsOnInsecureOrigin','HKLM:\SOFTWARE\Policies\Microsoft\Edge\OverrideSecurityRestrictionsOnInsecureOrigin') {" ^
  "  if (-not (Test-Path $chave)) { New-Item -Path $chave -Force | Out-Null }" ^
  "  $item = Get-Item -Path $chave;" ^
  "  $atuais = @($item.GetValueNames() | ForEach-Object { $item.GetValue($_) });" ^
  "  $n = 1; while ($item.GetValueNames() -contains [string]$n) { $n++ }" ^
  "  foreach ($e in $enderecos) { if ($atuais -notcontains $e) { New-ItemProperty -Path $chave -Name ([string]$n) -Value $e -PropertyType String -Force | Out-Null; $n++ } } }"
if errorlevel 1 (
  echo    ERRO: nao foi possivel gravar a politica do navegador.
  set "FALHOU=1"
) else (
  echo    OK
)

echo.
echo [3/3] Som dos avisos no Chrome e no Edge
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$sites = $env:SITES -split ',';" ^
  "foreach ($chave in 'HKLM:\SOFTWARE\Policies\Google\Chrome\AutoplayAllowlist','HKLM:\SOFTWARE\Policies\Microsoft\Edge\AutoplayAllowlist') {" ^
  "  if (-not (Test-Path $chave)) { New-Item -Path $chave -Force | Out-Null }" ^
  "  $item = Get-Item -Path $chave;" ^
  "  $atuais = @($item.GetValueNames() | ForEach-Object { $item.GetValue($_) });" ^
  "  $n = 1; while ($item.GetValueNames() -contains [string]$n) { $n++ }" ^
  "  foreach ($e in $sites) { if ($atuais -notcontains $e) { New-ItemProperty -Path $chave -Name ([string]$n) -Value $e -PropertyType String -Force | Out-Null; $n++ } } }"
if errorlevel 1 (
  echo    ERRO: nao foi possivel liberar o som no navegador.
  set "FALHOU=1"
) else (
  echo    OK
)

echo.
echo Teste do endereco:
powershell -NoProfile -Command "if (Test-NetConnection -ComputerName $env:NOME -Port 80 -InformationLevel Quiet -WarningAction SilentlyContinue) { exit 0 } else { exit 1 }"
if errorlevel 1 (
  echo    %NOME% nao respondeu na porta 80. Verifique a rede/VPN e o servidor.
) else (
  echo    %NOME% respondeu. OK
)

echo.
if defined FALHOU (
  echo Terminou com erro em alguma etapa ^(veja acima^).
) else (
  echo Pronto!
)
echo  - Feche TODAS as janelas do Chrome/Edge e abra de novo.
echo  - Acesse: http://%NOME%
echo  - No helpdesk, clique no sino e em "Receber avisos no Windows".
echo.
pause
