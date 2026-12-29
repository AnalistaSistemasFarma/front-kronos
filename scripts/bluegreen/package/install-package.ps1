<#
.SYNOPSIS
  Installs in the INACTIVE colour a package that was built outside the server.
  It never changes the active version: switch.ps1 does that, as always.

.DESCRIPTION
  Called two times by main.yml (job "build"), only in the package route:
    -CheckOnly  from a temporary copy of the scripts of the new commit, BEFORE
                the inactive folder changes. A refusal keeps the previous build
                ready for a return.
    (install)   from the inactive folder, already at the new commit.

  The package is accepted only if file, manifest, commit and published hash
  agree, and only from <StateDir>\incoming\<commit>.zip.

  -CheckOnly needs in $SourceDir the files of the new commit: prisma\,
  package.json and scripts\bluegreen\. All the database checks only read.

  ASCII on purpose: PowerShell 5.1 reads a .ps1 without BOM as ANSI.
#>
param(
  [Parameter(Mandatory = $true)][string]$StateDir,
  [Parameter(Mandatory = $true)][ValidatePattern('^[AB]$')][string]$Color,
  [Parameter(Mandatory = $true)][ValidatePattern('^[0-9a-f]{40}$')][string]$Sha,
  [Parameter(Mandatory = $true)][ValidatePattern('^[0-9a-f]{64}$')][string]$Sha256,
  [string]$RunId = 'manual',
  [string]$SourceDir = '',
  [ValidateSet('strict', 'warn')][string]$SchemaMode = 'strict',
  [switch]$AllowDependencyInstall,
  [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
$scripts = Split-Path $PSScriptRoot -Parent
. (Join-Path $scripts 'lib.ps1')
try { (Get-Process -Id $PID).PriorityClass = 'BelowNormal' } catch { Write-Host "::warning::Could not lower the priority: $($_.Exception.Message)" }

$t0 = Get-Date
function Step([string]$m) { Write-Host ("[{0,6:N1}s] {1}" -f ((Get-Date) - $t0).TotalSeconds, $m) }

function Invoke-Git {
  # Quote '--' in the calls: PowerShell removes a bare one before a function gets it.
  # git writes notices to stderr: with Stop, PowerShell 5.1 would take them as errors.
  $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { $out = & git @args 2>$null; $script:gitCode = $LASTEXITCODE; return $out } finally { $ErrorActionPreference = $prev }
}

function Get-DepsHash([string]$Folder) {
  # Same mark as build-inactive.ps1: both routes share node_modules.
  $h = ''
  foreach ($f in 'package.json', 'package-lock.json') {
    $p = Join-Path $Folder $f
    if (Test-Path -LiteralPath $p) { $h += (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash }
  }
  return $h
}

function Test-DepsInstalled([string]$Folder) {
  $mark = Join-Path $Folder 'node_modules\.bluegreen-deps.sha'
  if (-not (Test-Path -LiteralPath $mark)) { return $false }
  return (Get-Content -LiteralPath $mark -Raw).Trim() -eq (Get-DepsHash $Folder)
}

function Remove-Folder([string]$Path) {
  if (Test-Path -LiteralPath $Path) { Remove-Item -LiteralPath $Path -Recurse -Force }
}

$cfg = Get-BgConfig $StateDir
$active = Get-BgActive $StateDir
if ($active.color -eq $Color) { throw "Colour $Color is ACTIVE: nothing is installed over the version that works." }
$c = Get-BgColor $cfg $Color
$dir = $c.dir

# ---- 1. guards
Assert-Pm2Daemon $cfg
Assert-FreeRam ([int](Get-Opt $cfg 'guards.minFreeMbPackage' 3000)) 'install the package'
if (Test-Pm2App $c.name) { throw "pm2 has the app $($c.name) of the inactive colour. Check it by hand." }

# ---- 2. file, manifest, commit and published hash
$incoming = Join-Path $StateDir 'incoming'
$zip = Join-Path $incoming "$Sha.zip"
$manifestFile = Join-Path $incoming "$Sha.json"
foreach ($f in $zip, $manifestFile) {
  $item = Get-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue
  if (-not $item) { throw "The package is not complete in the server: $(Split-Path $f -Leaf) is missing." }
  if ($item.LinkType -or $item.PSIsContainer) { throw "$(Split-Path $f -Leaf) is not a normal file." }
}
$manifest = Read-JsonFile $manifestFile
if ($manifest.version -ne 1) { throw 'The manifest has an unknown version.' }
if ($manifest.sha -cne $Sha) { throw 'The manifest is of another commit.' }
if ($manifest.zipSha256 -cne $Sha256) { throw 'The hash in the manifest is not the published one.' }
if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant() -cne $Sha256) { throw 'The hash of the file is not the published one.' }
$buildId = [string]$manifest.buildId
if (-not $buildId.StartsWith($Sha.Substring(0, 12) + '-', [StringComparison]::Ordinal)) { throw 'The build id is of another commit.' }
Step "Package of $Sha accepted (built $($manifest.builtAt))"

# ---- 3. settings of the server
$envFile = Join-Path $dir '.env'
$dbconfig = Join-Path $dir 'dbconfig.js'
foreach ($f in $envFile, $dbconfig, (Join-Path $dir 'mcp\.env')) { if (-not (Test-Path -LiteralPath $f)) { throw "Missing in the inactive folder: $(Split-Path $f -Leaf)" } }
node (Join-Path $PSScriptRoot 'server-env.cjs') check $manifestFile $envFile $dbconfig
if ($LASTEXITCODE -ne 0) { throw 'The settings of the server are not those of the package (see the names above). Build the package again.' }
Step 'Settings match'

# ---- 4. dependencies: without an explicit yes, a change stops
$changed = @()
if ($CheckOnly) {
  [void](Invoke-Git -C $dir diff --quiet HEAD $Sha '--' package.json package-lock.json mcp/package.json mcp/package-lock.json)
  if ($gitCode -ne 0) { $changed += 'the new commit' }
}
foreach ($f in $dir, (Join-Path $dir 'mcp')) { if (-not (Test-DepsInstalled $f)) { $changed += "folder $(Split-Path $f -Leaf)" } }
if ($changed.Count -gt 0) {
  if (-not $AllowDependencyInstall) {
    throw "Dependencies changed ($($changed -join ', ')). Nothing is installed without a yes: run the workflow by hand with build_source = package and dependency_install = allow."
  }
  Write-Host "::notice::Dependencies changed ($($changed -join ', ')); the installation is allowed in this run."
} else { Step 'Dependencies unchanged' }

if ($CheckOnly) {
  # ---- 5. pending SQL, read only, with the files of the new commit
  if (-not $SourceDir) { throw '-CheckOnly needs -SourceDir' }
  $saved = @{ NODE_PATH = $env:NODE_PATH; DATABASE_URL = $env:DATABASE_URL }
  $codes = @()
  try {
    Copy-Item -LiteralPath $dbconfig -Destination (Join-Path $SourceDir 'dbconfig.js') -Force
    $env:NODE_PATH = Join-Path $dir 'node_modules'
    node "--env-file=$envFile" (Join-Path $scripts 'verificar-objetos-sql.cjs') $SourceDir
    $codes += $LASTEXITCODE
    [void](Invoke-Git -C $dir diff --quiet $active.sha $Sha '--' prisma)
    if ($gitCode -ne 0) {
      $env:DATABASE_URL = (node (Join-Path $PSScriptRoot 'read-env.cjs') $envFile DATABASE_URL)
      $env:GIT_DIR = (Invoke-Git -C $dir rev-parse --absolute-git-dir)
      # The check calls "npx prisma": here it is the one that is already installed, never a download.
      $prismaCli = Join-Path $dir 'node_modules\prisma\build\index.js'
      function npx { $rest = @($args | Select-Object -Skip 1); & node $prismaCli @rest }
      & (Join-Path $scripts 'verificar-esquema.ps1') -Dir $SourceDir -OldSha $active.sha -NewSha $Sha
      $codes += $LASTEXITCODE
    }
  } finally {
    foreach ($k in $saved.Keys) { [Environment]::SetEnvironmentVariable($k, $saved[$k]) }
    Remove-Item -LiteralPath 'Env:GIT_DIR' -ErrorAction SilentlyContinue
  }
  if (@($codes | Where-Object { $_ -ne 0 }).Count -gt 0) {
    if ($SchemaMode -eq 'strict') { throw "The database is not ready for this commit (codes $($codes -join ', ')). Apply the pending SQL and run the workflow again." }
    Write-Host "::warning::Database check with codes $($codes -join ', ') (mode warn: it goes on)."
  }
  Step 'CHECK OK: the inactive folder did not change'
  exit 0
}

# ---- 6. installation in the inactive folder
if ((Invoke-Git -C $dir rev-parse HEAD) -cne $Sha) { throw 'The inactive folder is not at the commit of the package.' }
$stamp = Join-Path $dir '.bluegreen-build.json'
if (Test-Path -LiteralPath $stamp) { Remove-Item -LiteralPath $stamp -Force }
if ([bool](Get-Opt $cfg 'build.cleanOrphans' $false)) { Clear-OrphansInDir $cfg $dir }
if ((Get-NodeProcsInDir $dir).Count -gt 0) { throw "A node process uses $dir." }

foreach ($f in $dir, (Join-Path $dir 'mcp')) {
  if (Test-DepsInstalled $f) { continue }
  Step "npm install in $(Split-Path $f -Leaf)..."
  $env:OPENUI_TELEMETRY_DISABLED = '1'
  Push-Location $f
  try {
    npm install --prefer-offline --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'npm install failed' }
    [void](Invoke-Git checkout '--' package-lock.json)
  } finally { Pop-Location }
  [IO.File]::WriteAllText((Join-Path $f 'node_modules\.bluegreen-deps.sha'), (Get-DepsHash $f))
}

$in = Join-Path $dir '.next-incoming'
Remove-Folder $in   # only an interrupted installation leaves it
New-Item -ItemType Directory -Path $in | Out-Null
tar.exe -xf $zip -C $in
if ($LASTEXITCODE -ne 0) { throw 'Could not unpack the package.' }
$newNext = Join-Path $in '.next'
$newMcp = Join-Path $in 'mcp\dist'
foreach ($f in (Join-Path $newNext 'BUILD_ID'), (Join-Path $newMcp 'server.js')) { if (-not (Test-Path -LiteralPath $f)) { throw "The package has no $(Split-Path $f -Leaf)." } }
if ((Get-Content -LiteralPath (Join-Path $newNext 'BUILD_ID') -Raw).Trim() -cne $buildId) { throw 'BUILD_ID is not the one of the manifest.' }
node (Join-Path $PSScriptRoot 'server-env.cjs') fill $newNext $envFile
if ($LASTEXITCODE -ne 0) { throw 'Could not write the values of the server in the package.' }
Step 'Unpacked and completed'

Push-Location $dir
try {
  # It keeps the installed client only when it is surely the same; any doubt = generate.
  node (Join-Path $PSScriptRoot 'generate-prisma.cjs') $dir
  if ($LASTEXITCODE -ne 0) { throw 'prisma generate failed' }
} finally { Pop-Location }
Step 'Prisma client ready'

# One previous build stays in the folder, for an inspection.
$places = @(
  @{ from = $newNext; to = (Join-Path $dir '.next'); keep = (Join-Path $dir '.next-old') },
  @{ from = $newMcp; to = (Join-Path $dir 'mcp\dist'); keep = (Join-Path $dir 'mcp\dist-old') }
)
foreach ($p in $places) {
  Remove-Folder $p.keep
  if (Test-Path -LiteralPath $p.to) { Move-Item -LiteralPath $p.to -Destination $p.keep }
  Move-Item -LiteralPath $p.from -Destination $p.to
}
Remove-Folder $in

# ---- 7. seal: only now switch.ps1 accepts the folder
Write-JsonFile $stamp ([ordered]@{ color = $Color; sha = $Sha; runId = [string]$RunId; builtAt = (Get-Date).ToString('yyyy-MM-ddTHH:mm:sszzz'); source = 'package'; zipSha256 = $Sha256 })

# ---- 8. packages: this one and the one of the active version stay
foreach ($item in @(Get-ChildItem -LiteralPath $incoming -File)) {
  if ($item.Name -cmatch '^([0-9a-f]{40})\.(zip|json)$' -and $Matches[1] -cne $Sha -and $Matches[1] -cne $active.sha) {
    Remove-Item -LiteralPath $item.FullName -Force
    Write-Host "Old package deleted: $($item.Name)"
  }
}
Step "INSTALLED in colour $Color ($Sha). The active version ($($active.color)) did not change."
