@echo off
rem Zera as tarefas de teste para comecar do inicio.
rem Antes de apagar, faz um backup do banco e dos anexos (pasta backups\).
rem O resultado fica registrado em logs\zerar-tarefas.log.
cd /d "%~dp0"
echo.
echo ============================================================
echo  ZERAR TAREFAS
echo  Apaga TODAS as tarefas, anexos e notificacoes (numeracao volta para #1).
echo  Usuarios, empresas, setores e assuntos NAO sao apagados.
echo ============================================================
echo.
set "REUNIOES="
set /p RESP_R=Apagar tambem as reunioes? (S/N) 
if /i "%RESP_R%"=="S" set "REUNIOES=--reunioes"
set /p RESP_Z=Isto nao tem volta. Digite ZERAR para confirmar: 
if /i not "%RESP_Z%"=="ZERAR" (
  echo.
  echo Cancelado. Nada foi apagado.
  pause
  exit /b
)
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
node scripts\zerar-tarefas.js --confirmado %REUNIOES%
if errorlevel 1 (
  echo.
  echo Deu erro ao zerar. Veja logs\zerar-tarefas.log
)
echo.
pause
