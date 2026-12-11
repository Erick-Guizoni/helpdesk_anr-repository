@echo off
rem ============================================================
rem  Helpdesk ANR - desfaz o liberar-notificacoes.bat: tira os
rem  enderecos do helpdesk da politica do Chrome e do Edge.
rem  Pede permissao de administrador.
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
  "  if (-not (Test-Path $chave)) { continue }" ^
  "  $item = Get-Item -Path $chave;" ^
  "  $resto = @($item.GetValueNames() | Sort-Object { [int]$_ } | ForEach-Object { $item.GetValue($_) } | Where-Object { $enderecos -notcontains $_ });" ^
  "  foreach ($nome in $item.GetValueNames()) { Remove-ItemProperty -Path $chave -Name $nome }" ^
  "  $n = 1; foreach ($e in $resto) { New-ItemProperty -Path $chave -Name ([string]$n) -Value $e -PropertyType String | Out-Null; $n++ }" ^
  "  Write-Host ('OK: ' + $chave) }"
echo.
echo Pronto. Feche e abra o navegador de novo.
echo.
pause
