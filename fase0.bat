@echo off
rem Duplo clique para finalizar a fase 0 do Helpdesk ANR.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0fase0.ps1"
if errorlevel 1 (
  echo.
  echo Algo deu errado. Copie a mensagem acima e mande para o Claude.
)
pause
