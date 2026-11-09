@echo off
rem Faz um backup do banco e dos anexos agora (pasta backups\).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows\backup-banco.ps1"
pause
