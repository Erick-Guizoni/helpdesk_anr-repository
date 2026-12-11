@echo off
rem Encerra o Helpdesk (para o servidor). O site fica fora do ar ate
rem rodar o reiniciar-servico.bat ou o computador ser reiniciado.
rem Pede permissao de administrador.
powershell -NoProfile -Command "Start-Process powershell -Verb RunAs -Wait -ArgumentList '-NoProfile -ExecutionPolicy Bypass -File \"%~dp0scripts\windows\encerrar-servico.ps1\"'"
