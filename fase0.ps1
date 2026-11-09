# Helpdesk ANR - finalizacao da fase 0
# Executar pelo arquivo fase0.bat (duplo clique).
# 1. Apaga arquivos que ficaram obsoletos
# 2. Garante HOST no .env
# 3. Faz backup do banco (pg_dump), se disponivel
# 4. Aplica as migracoes (npm run migrar)
# 5. Sobe o servidor em modo dev (npm run dev)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

function Titulo($texto) { Write-Host ""; Write-Host "== $texto ==" -ForegroundColor Cyan }

# 1. Arquivos obsoletos ------------------------------------------------------
Titulo 'Removendo arquivos obsoletos'
$obsoletos = @(
  'sql\003_urgencias.sql',
  'sql\002_seed.sql',
  'public\js\tarefas.js',
  'server\routes\anexos',
  'server\routes\auth',
  'server\routes\consulta',
  'server\routes\empresas',
  'server\routes\reunioes'
)
foreach ($arquivo in $obsoletos) {
  if (Test-Path -LiteralPath $arquivo -PathType Leaf) {
    Remove-Item -LiteralPath $arquivo
    Write-Host "Apagado: $arquivo"
  } else {
    Write-Host "Ja nao existe: $arquivo" -ForegroundColor DarkGray
  }
}

# 2. HOST no .env ------------------------------------------------------------
Titulo 'Conferindo .env'
if (-not (Test-Path -LiteralPath '.env')) { throw 'Arquivo .env nao encontrado.' }
$linhasEnv = Get-Content -LiteralPath '.env'
if (-not ($linhasEnv | Where-Object { $_ -match '^\s*HOST\s*=' })) {
  Add-Content -LiteralPath '.env' -Value "`r`nHOST=192.168.0.162"
  Write-Host 'HOST=192.168.0.162 adicionado ao .env'
} else {
  Write-Host 'HOST ja definido no .env'
}

# Le as variaveis do .env para o backup
$envVars = @{}
foreach ($linha in Get-Content -LiteralPath '.env') {
  if ($linha -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$') {
    $envVars[$Matches[1]] = $Matches[2].Trim().Trim('"').Trim("'")
  }
}

# 3. Backup do banco ---------------------------------------------------------
Titulo 'Backup do banco'
$pgDump = Get-Command pg_dump -ErrorAction SilentlyContinue
if (-not $pgDump) {
  $candidato = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\pg_dump.exe' -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1
  if ($candidato) { $pgDump = $candidato.FullName } else { $pgDump = $null }
} else {
  $pgDump = $pgDump.Source
}

if ($pgDump) {
  New-Item -ItemType Directory -Force -Path 'backups' | Out-Null
  $destino = "backups\banco_$(Get-Date -Format 'yyyyMMdd_HHmm').sql"
  $env:PGPASSWORD = $envVars['PGPASSWORD']
  $pgHost = if ($envVars['PGHOST']) { $envVars['PGHOST'] } else { 'localhost' }
  $pgPort = if ($envVars['PGPORT']) { $envVars['PGPORT'] } else { '5432' }
  & $pgDump -h $pgHost -p $pgPort -U $envVars['PGUSER'] -d $envVars['PGDATABASE'] -f $destino
  Remove-Item Env:PGPASSWORD
  if ($LASTEXITCODE -ne 0) { throw 'pg_dump falhou. Migracao NAO aplicada.' }
  Write-Host "Backup salvo em $destino"
} else {
  Write-Host 'pg_dump nao encontrado neste PC.' -ForegroundColor Yellow
  $resposta = Read-Host 'Continuar SEM backup do banco? (s/N)'
  if ($resposta -notmatch '^[sS]$') { throw 'Cancelado pelo usuario.' }
}

# 4. Migracoes ---------------------------------------------------------------
Titulo 'Aplicando migracoes'
npm run migrar
if ($LASTEXITCODE -ne 0) { throw 'Migracao falhou. Veja a mensagem acima.' }

# 5. Servidor ----------------------------------------------------------------
Titulo 'Iniciando o servidor (Ctrl+C para parar)'
npm run dev
