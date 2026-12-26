<#
.SYNOPSIS
  Construye la carpeta del color INACTIVO (PRUEBAS en la .230 o PRODUCCION en
  serfarma05) sin tocar el color que esta atendiendo.

.DESCRIPTION
  Lo llaman .github/workflows/deploy-testing.yml y main.yml (job "build")
  DESPUES de dejar el codigo de la carpeta inactiva en el commit a desplegar.
  Nada corre desde esta carpeta, asi que no hay binarios nativos bloqueados ni
  hace falta detener pm2 (en produccion, con build.cleanOrphans, antes se
  cierran los node HUERFANOS que aun retengan archivos de la carpeta; si un
  proceso VIVO de pm2 la usa, se aborta):
    1. borra el sello de build (si este build se cancela, switch.ps1 no activa
       una carpeta a medio construir);
    2. enlaza .env y mcp\.env desde la carpeta canonica (symlink) y copia
       dbconfig.js (Turbopack no resuelve imports enlazados fuera del proyecto);
       nunca se imprimen;
    3. npm install del front y del MCP solo si cambiaron package.json o
       package-lock.json desde la ultima instalacion en ESTA carpeta;
    4. prisma generate, migracion aditiva, next build (con un reintento),
       build del MCP;
    5. escribe el sello .bluegreen-build.json con sha y run id.

  Archivo en ASCII a proposito: PowerShell 5.1 lee .ps1 sin BOM como ANSI.
#>
param(
  [Parameter(Mandatory = $true)][string]$StateDir,
  [Parameter(Mandatory = $true)][string]$Color,
  [Parameter(Mandatory = $true)][string]$Sha,
  [string]$RunId = 'manual',
  # Folder with a build made by the "build" job of deploy-testing.yml (.next and mcp\dist of this
  # same commit). When it is given, this server does not compile: it only installs the result.
  [string]$Prebuilt = ''
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib.ps1')

# Prioridad baja para este proceso y sus hijos (npm, prisma, next build): la .230
# tiene 4 CPU y, a prioridad normal, la version activa llego a tardar 1-12 s por
# peticion durante el build (ensayo 2026-11-04). En Windows los hijos heredan
# BelowNormal.
try { (Get-Process -Id $PID).PriorityClass = 'BelowNormal' } catch { Write-Host "::warning::No se pudo bajar la prioridad: $($_.Exception.Message)" }

$cfg = Get-BgConfig $StateDir
$active = Get-BgActive $StateDir
if ($active.color -eq $Color) { throw "El color $Color esta ACTIVO; no se construye encima de la version que atiende." }
$c = Get-BgColor $cfg $Color
$dir = $c.dir
$stamp = Join-Path $dir '.bluegreen-build.json'
$t0 = Get-Date
function Step([string]$m) { Write-Host ("[{0,6:N1}s] {1}" -f ((Get-Date) - $t0).TotalSeconds, $m) }

if (Test-Path -LiteralPath $stamp) { Remove-Item -LiteralPath $stamp -Force }

# Produccion: el daemon de pm2 debe ser el del servicio (sin llamar a pm2) y
# debe haber RAM para compilar sin ahogar la version activa (incidente 2026-10-05).
Assert-Pm2Daemon $cfg
Assert-FreeRam ([int](Get-Opt $cfg 'guards.minFreeMbBuild' 0)) 'compilar'

if ([bool](Get-Opt $cfg 'build.cleanOrphans' $false)) {
  if (Test-Pm2App $c.name) { throw "pm2 tiene registrada la app $($c.name) (color inactivo). No se construye encima: revisar a mano." }
  Clear-OrphansInDir $cfg $dir
} else {
  # Procesos node vivos dentro de la carpeta (no deberia haber ninguno): solo se avisa.
  $vivos = Get-NodeProcsInDir $dir
  foreach ($p in $vivos) { Write-Host "::warning::node vivo en la carpeta inactiva: PID $($p.ProcessId) $($p.CommandLine)" }
}

# ---- enlaces a los archivos con secretos (fuente unica: carpeta canonica)
if ($cfg.linkFrom -and ($cfg.linkFrom.TrimEnd('\') -ne $dir.TrimEnd('\'))) {
  foreach ($rel in $cfg.links) {
    $src = Join-Path $cfg.linkFrom $rel
    $dst = Join-Path $dir $rel
    if (-not (Test-Path -LiteralPath $src)) { Write-Host "::warning::No existe $src; no se enlaza $rel"; continue }
    $item = Get-Item -LiteralPath $dst -Force -ErrorAction SilentlyContinue
    if ($item -and $item.LinkType -eq 'SymbolicLink' -and (@($item.Target)[0] -eq $src)) { continue }
    if ($item) { Remove-Item -LiteralPath $dst -Force }
    $parent = Split-Path $dst -Parent
    if (-not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent | Out-Null }
    New-Item -ItemType SymbolicLink -Path $dst -Target $src | Out-Null
    Write-Host "Enlace $rel -> $src"
  }
  foreach ($rel in @($cfg.copies)) {
    if (-not $rel) { continue }
    $src = Join-Path $cfg.linkFrom $rel
    $dst = Join-Path $dir $rel
    if (-not (Test-Path -LiteralPath $src)) { Write-Host "::warning::No existe $src; no se copia $rel"; continue }
    $item = Get-Item -LiteralPath $dst -Force -ErrorAction SilentlyContinue
    if ($item -and $item.LinkType) { Remove-Item -LiteralPath $dst -Force }
    Copy-Item -LiteralPath $src -Destination $dst -Force
    Write-Host "Copia $rel desde $src"
  }
}
if (-not (Test-Path (Join-Path $dir '.env'))) { throw "FALTA .env en $dir" }
if ($cfg.mcp.enabled -and -not (Test-Path (Join-Path $dir 'mcp\.env'))) { throw "FALTA mcp\.env en $dir" }

function Get-DepsHash([string]$Folder) {
  $h = ''
  foreach ($f in 'package.json', 'package-lock.json') {
    $p = Join-Path $Folder $f
    if (Test-Path -LiteralPath $p) { $h += (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash }
  }
  return $h
}

function Install-IfChanged([string]$Folder, [string]$Label) {
  # El sello vive DENTRO de node_modules: si se borra node_modules, se reinstala.
  $mark = Join-Path $Folder 'node_modules\.bluegreen-deps.sha'
  $want = Get-DepsHash $Folder
  $have = if (Test-Path -LiteralPath $mark) { (Get-Content -LiteralPath $mark -Raw).Trim() } else { '' }
  if ($have -eq $want) { Step "npm install ($Label): dependencias sin cambios, se reutiliza node_modules"; return }
  Step "npm install ($Label)..."
  # Opt out of the install telemetry of @openuidev/lang-core (postinstall).
  $env:OPENUI_TELEMETRY_DISABLED = '1'
  Push-Location $Folder
  try {
    npm install --prefer-offline --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw "npm install ($Label) fallo" }
    # npm install puede reescribir el lock; se devuelve al del commit para que
    # git quede limpio y el hash coincida con el del repo.
    $prevEap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    git checkout -- package-lock.json 2>&1 | Out-Null
    $ErrorActionPreference = $prevEap
  } finally { Pop-Location }
  [IO.File]::WriteAllText($mark, (Get-DepsHash $Folder))
  Step "npm install ($Label) listo"
}

Push-Location $dir
try {
  Install-IfChanged $dir 'front'

  # With a prebuilt release, the Prisma client and the voice migration are repeated only when their
  # inputs changed in this folder. The mark lives next to the generated client: without it, both run.
  $prismaMark = Join-Path $dir 'app\generated\prisma\.bluegreen-prisma.sha'
  $voiceSql = 'prisma/migrations/20260921193000_chat_voice_shared_state/migration.sql'
  $prismaWant = ((@('prisma/schema.prisma', 'package-lock.json', $voiceSql) | ForEach-Object { (Get-FileHash -LiteralPath $_ -Algorithm SHA256).Hash }) -join '')
  $prismaHave = if ($Prebuilt -and (Test-Path -LiteralPath $prismaMark)) { (Get-Content -LiteralPath $prismaMark -Raw).Trim() } else { '' }
  if ($prismaHave -eq $prismaWant) {
    Step 'prisma: esquema sin cambios, se reutiliza el cliente generado'
  } else {
    Remove-Item -LiteralPath $prismaMark -Force -ErrorAction SilentlyContinue
    Step 'prisma generate...'
    npx prisma generate
    if ($LASTEXITCODE -ne 0) { throw 'prisma generate fallo' }

    # Solo PRUEBAS. En produccion los SQL son manuales y previos al merge
    # (build.voiceMigration = false); el workflow solo los verifica.
    if ([bool](Get-Opt $cfg 'build.voiceMigration' $true)) {
      Step 'migracion aditiva de estado compartido de voz...'
      npx prisma db execute --schema prisma/schema.prisma --file $voiceSql
      if ($LASTEXITCODE -ne 0) { throw 'migracion de voz fallo' }
    }
    if ($Prebuilt) { [IO.File]::WriteAllText($prismaMark, $prismaWant) }
  }

  if ($Prebuilt) {
    Step 'instalo el build ya hecho (sin compilar en este servidor)...'
    $builtSha = [IO.File]::ReadAllText((Join-Path $Prebuilt 'RELEASE_SHA')).Trim()
    if ($builtSha -ne $Sha) { throw "El build recibido es de $builtSha y se despliega $Sha." }
    if (-not (Test-Path -LiteralPath (Join-Path $Prebuilt '.next\BUILD_ID'))) { throw 'El build recibido no trae .next\BUILD_ID' }
    # /MIR deja la carpeta igual a la recibida; robocopy devuelve 8 o mas solo si falla.
    robocopy (Join-Path $Prebuilt '.next') (Join-Path $dir '.next') /MIR /MT:8 /R:2 /W:2 /NFL /NDL /NJH /NP | Out-Host
    if ($LASTEXITCODE -ge 8) { throw "robocopy .next fallo ($LASTEXITCODE)" }
    if ($cfg.mcp.enabled) {
      Install-IfChanged (Join-Path $dir 'mcp') 'mcp'
      robocopy (Join-Path $Prebuilt 'mcp\dist') (Join-Path $dir 'mcp\dist') /MIR /R:2 /W:2 /NFL /NDL /NJH /NP | Out-Host
      if ($LASTEXITCODE -ge 8) { throw "robocopy mcp fallo ($LASTEXITCODE)" }
    }
    $global:LASTEXITCODE = 0
    Step 'build instalado'
  } else {
  Step 'next build...'
  $env:GITHUB_SHA = $Sha
  npm run build
  if ($LASTEXITCODE -ne 0) {
    Write-Host 'fallo el primer intento de build; espero y reintento una vez'
    Start-Sleep -Seconds 5
    npm run build
    if ($LASTEXITCODE -ne 0) { throw 'npm run build (front) fallo tras reintento' }
  }
  if (-not (Test-Path '.next\BUILD_ID')) { throw 'No quedo .next\BUILD_ID' }
  Step 'next build listo'

  if ($cfg.mcp.enabled) {
    Install-IfChanged (Join-Path $dir 'mcp') 'mcp'
    Step 'build MCP...'
    Push-Location (Join-Path $dir 'mcp')
    try {
      npm run build
      if ($LASTEXITCODE -ne 0) { throw 'npm run build (mcp) fallo' }
    } finally { Pop-Location }
  }
  }
} finally { Pop-Location }

Write-JsonFile $stamp ([ordered]@{ color = $Color; sha = $Sha; runId = [string]$RunId; builtAt = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz') })
Step "BUILD OK en $dir (color $Color, sha $Sha). La version activa ($($active.color)) siguio atendiendo todo el tiempo."
