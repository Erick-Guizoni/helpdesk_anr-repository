@echo off
rem Zera as tarefas de teste para comecar do inicio.
rem Antes de apagar, faz um backup do banco e dos anexos (pasta backups\).
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo === 1/2 Backup antes de apagar ===
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows\backup-banco.ps1"
if errorlevel 1 (
  echo.
  echo O backup falhou. Nada foi apagado.
  pause
  exit /b 1
)
echo.
echo === 2/2 Zerar tarefas ===
node scripts\zerar-tarefas.js
echo.
pause
