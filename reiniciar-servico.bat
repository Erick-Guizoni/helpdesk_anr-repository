@echo off
rem Reinicia o Helpdesk (depois de copiar uma atualizacao para o servidor).
rem Pede permissao de administrador. Migracoes do banco rodam sozinhas.
powershell -NoProfile -Command "Start-Process powershell -Verb RunAs -Wait -ArgumentList '-NoProfile -ExecutionPolicy Bypass -File \"%~dp0scripts\windows\reiniciar-servico.ps1\"'"
