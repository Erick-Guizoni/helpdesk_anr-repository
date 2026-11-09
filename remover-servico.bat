@echo off
rem Remove as tarefas do Helpdesk e para o servidor. Nao apaga dados.
powershell -NoProfile -Command "Start-Process powershell -Verb RunAs -Wait -ArgumentList '-NoProfile -ExecutionPolicy Bypass -NoExit -File \"%~dp0scripts\windows\remover-servico.ps1\"'"
