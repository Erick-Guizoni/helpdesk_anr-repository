# Helpdesk ANR - backup diario
# Roda sozinho todo dia (tarefa agendada criada pelo instalar-servico.bat),
# ou na mao: botao direito > Executar com o PowerShell.
#
# 1. Banco: pg_dump em formato compactado (.dump), em backups\
#    Para restaurar: pg_restore -d NOME_DO_BANCO -c arquivo.dump
# 2. Anexos: copia espelhada de server\uploads em backups\anexos
# 3. Apaga backups do banco com mais de 30 dias
# 4. Se o log do servidor passar de 20 MB, guarda como .old e comeca outro

$ErrorActionPreference = 'Stop'
$raiz = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$pastaBackup = Join-Path $raiz 'backups'
$logBackup = Join-Path $pastaBackup 'backup.log'
$diasGuardar = 30

New-Item -ItemType Directory -Force -Path $pastaBackup | Out-Null

function Registrar($texto) {
  $linha = "{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $texto
  Add-Content -LiteralPath $logBackup -Value $linha
  Write-Host $linha
}

try {
  # --- Le o .env -----------------------------------------------------------
  $arquivoEnv = Join-Path $raiz '.env'
  if (-not (Test-Path -LiteralPath $arquivoEnv)) { throw "Arquivo .env nao encontrado em $raiz" }
  $envVars = @{}
  foreach ($linha in Get-Content -LiteralPath $arquivoEnv) {
    if ($linha -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$') {
      $envVars[$Matches[1]] = $Matches[2].Trim().Trim('"').Trim("'")
    }
  }

  # --- Acha o pg_dump ------------------------------------------------------
  $pgDump = $null
  $comando = Get-Command pg_dump -ErrorAction SilentlyContinue
  if ($comando) { $pgDump = $comando.Source }
  if (-not $pgDump) {
    $candidato = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\pg_dump.exe' -ErrorAction SilentlyContinue |
      Sort-Object FullName -Descending | Select-Object -First 1
    if ($candidato) { $pgDump = $candidato.FullName }
  }
  if (-not $pgDump) { throw 'pg_dump nao encontrado. Instale as ferramentas do PostgreSQL ou ajuste o PATH.' }

  # --- 1. Banco ------------------------------------------------------------
  $destino = Join-Path $pastaBackup ("banco_{0}.dump" -f (Get-Date -Format 'yyyyMMdd_HHmm'))
  $pgHost = if ($envVars['PGHOST']) { $envVars['PGHOST'] } else { 'localhost' }
  $pgPort = if ($envVars['PGPORT']) { $envVars['PGPORT'] } else { '5432' }

  $env:PGPASSWORD = $envVars['PGPASSWORD']
  & $pgDump -h $pgHost -p $pgPort -U $envVars['PGUSER'] -d $envVars['PGDATABASE'] -Fc -f $destino
  $codigo = $LASTEXITCODE
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
  if ($codigo -ne 0) { throw "pg_dump terminou com erro (codigo $codigo)." }

  $tamanho = [math]::Round((Get-Item -LiteralPath $destino).Length / 1MB, 2)
  Registrar "Banco salvo em $destino ($tamanho MB)"

  # --- 2. Anexos -----------------------------------------------------------
  $uploads = Join-Path $raiz 'server\uploads'
  if (Test-Path -LiteralPath $uploads) {
    $espelho = Join-Path $pastaBackup 'anexos'
    # /MIR espelha (inclui remocoes); codigos de saida abaixo de 8 sao sucesso.
    robocopy $uploads $espelho /MIR /R:2 /W:5 /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "Falha ao copiar anexos (robocopy $LASTEXITCODE)." }
    Registrar "Anexos espelhados em $espelho"
  }

  # --- 3. Retencao ---------------------------------------------------------
  $limite = (Get-Date).AddDays(-$diasGuardar)
  $antigos = Get-ChildItem -LiteralPath $pastaBackup -Filter 'banco_*' -File |
    Where-Object { $_.LastWriteTime -lt $limite }
  foreach ($arquivo in $antigos) {
    Remove-Item -LiteralPath $arquivo.FullName
    Registrar "Removido backup antigo: $($arquivo.Name)"
  }

  # --- 4. Log do servidor --------------------------------------------------
  $logServidor = Join-Path $raiz 'logs\servidor.log'
  if ((Test-Path -LiteralPath $logServidor) -and ((Get-Item -LiteralPath $logServidor).Length -gt 20MB)) {
    Move-Item -LiteralPath $logServidor -Destination "$logServidor.old" -Force
    Registrar 'Log do servidor passou de 20 MB e foi arquivado (servidor.log.old).'
  }

  Registrar 'Backup concluido.'
  exit 0
}
catch {
  Registrar "ERRO: $($_.Exception.Message)"
  exit 1
}
