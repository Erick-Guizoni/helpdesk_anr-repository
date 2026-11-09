@echo off
rem Instala o Helpdesk como tarefa do Windows (sobe sozinho ao ligar o PC)
rem e agenda o backup diario. Pede permissao de administrador.
powershell -NoProfile -Command "Start-Process powershell -Verb RunAs -Wait -ArgumentList '-NoProfile -ExecutionPolicy Bypass -NoExit -File \"%~dp0scripts\windows\instalar-servico.ps1\"'"
