# Helpdesk ANR - remove as tarefas criadas pelo instalar-servico.ps1
# Executar pelo remover-servico.bat (pede permissao de administrador).
# Nao apaga banco, backups, anexos nem logs.

$ErrorActionPreference = 'Stop'

foreach ($nome in @('Helpdesk ANR - Servidor', 'Helpdesk ANR - Backup')) {
  $tarefa = Get-ScheduledTask -TaskName $nome -ErrorAction SilentlyContinue
  if ($tarefa) {
    Stop-ScheduledTask -TaskName $nome -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $nome -Confirm:$false
    Write-Host "Removida: $nome"
  } else {
    Write-Host "Nao existia: $nome" -ForegroundColor DarkGray
  }
}

# A tarefa para o cmd.exe, mas o node.exe pode continuar rodando.
$processos = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
  Where-Object { $_.CommandLine -like '*server\index.js*' }
foreach ($p in $processos) {
  Stop-Process -Id $p.ProcessId -Force
  Write-Host "Servidor parado (processo $($p.ProcessId))."
}

Write-Host ''
Write-Host 'Pronto. Para desenvolver de novo, use npm run dev.'
