<#
.SYNOPSIS
  Zero-Docker Portable Slim LAN Arena launcher for Windows (USB-runnable).
.DESCRIPTION
  Runs embedded PGlite Postgres + Drizzle migrations + standalone Next.js Arena
  (`ARENA_PROFILE=lan-contest`) directly from a USB flash drive or local folder —
  zero Docker, zero Postgres installation, zero internet required.
.EXAMPLE
  .\start-portable-lan.ps1 -Contest "psut-2026"
.EXAMPLE
  .\start-portable-lan.ps1 -Contest "psut-2026" -Primary "https://arena.psutacm.com" -Token "pxl_node_..."
#>
param(
  [string]$Contest = '',
  [string]$Primary = '',
  [string]$Token = '',
  [string]$NodeId = '',
  [int]$Port = 0,
  [int]$DbPort = 0,
  [string]$DataDir = ''
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$appDir = Join-Path $scriptDir 'app'

# Load optional lan.env safely
$envFile = Join-Path $scriptDir 'lan.env'
if (Test-Path $envFile) {
  $allowed = @('LAN_CONTEST_SLUG', 'PXL_NODE_ID', 'PXL_PRIMARY_URL', 'PXL_NODE_TOKEN', 'PORT', 'PGLITE_PORT', 'APP_SECRET', 'PXL_LAN_DATA_DIR')
  foreach ($line in Get-Content $envFile) {
    $t = $line.Trim()
    if (-not $t -or $t.StartsWith('#')) { continue }
    if ($t -match '^([A-Z0-9_]+)\s*=\s*(.*)$') {
      $k = $Matches[1]
      $v = $Matches[2].Trim()
      if ($v.Length -ge 2 -and (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'")))) {
        $v = $v.Substring(1, $v.Length - 2)
      }
      if ($allowed -contains $k -and -not [Environment]::GetEnvironmentVariable($k)) {
        [Environment]::SetEnvironmentVariable($k, $v, 'Process')
      }
    }
  }
}

if (-not (Test-Path (Join-Path $appDir 'server.js'))) {
  Write-Error "app\server.js not found. Build this kit first with ./infra/lan/build-portable-lan.sh."
  exit 1
}

$nodeCandidates = @(
  (Join-Path $scriptDir 'node\node.exe'),
  (Join-Path $scriptDir 'node\bin\node.exe')
)
$nodeBin = $nodeCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $nodeBin) {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { $nodeBin = $cmd.Source }
}
if (-not $nodeBin) {
  Write-Error "Node.js 20+ not found on host and no portable node.exe bundled in .\node\."
  exit 1
}

$contestSlug = if ($Contest) { $Contest } else { $env:LAN_CONTEST_SLUG }
$primaryUrl = if ($Primary) { $Primary } else { $env:PXL_PRIMARY_URL }
$nodeToken = if ($Token) { $Token } else { $env:PXL_NODE_TOKEN }
$effectiveNodeId = if ($NodeId) { $NodeId } elseif ($env:PXL_NODE_ID) { $env:PXL_NODE_ID } else { 'lan-usb-win-1' }
$httpPort = if ($Port -gt 0) { $Port } elseif ($env:PORT) { [int]$env:PORT } else { 3000 }
$dbPort = if ($DbPort -gt 0) { $DbPort } elseif ($env:PGLITE_PORT) { [int]$env:PGLITE_PORT } else { 5434 }
if ($httpPort -lt 1 -or $httpPort -gt 65535) {
  Write-Error "Port must be an integer between 1 and 65535 (got $httpPort)."
  exit 2
}
if ($dbPort -lt 1 -or $dbPort -gt 65535) {
  Write-Error "DbPort must be an integer between 1 and 65535 (got $dbPort)."
  exit 2
}
$dataRoot = if ($DataDir) { $DataDir } elseif ($env:PXL_LAN_DATA_DIR) { $env:PXL_LAN_DATA_DIR } else { Join-Path $scriptDir 'data' }

$pgliteDir = Join-Path $dataRoot 'pglite'
$casDir = Join-Path $dataRoot 'cas'
$icpcDir = Join-Path $dataRoot 'icpc-data'
New-Item -ItemType Directory -Force -Path $pgliteDir, $casDir, $icpcDir | Out-Null

$secretFile = Join-Path $dataRoot '.app-secret'
if (-not $env:APP_SECRET -or $env:APP_SECRET.Length -lt 32) {
  if (Test-Path $secretFile) {
    $existing = (Get-Content $secretFile -Raw).Trim()
    if ($existing.Length -ge 32) {
      $env:APP_SECRET = $existing
    }
  }
  if (-not $env:APP_SECRET -or $env:APP_SECRET.Length -lt 32) {
    $generated = (& $nodeBin -e "console.log(require('crypto').randomBytes(32).toString('hex'))").Trim()
    Set-Content -Path $secretFile -Value $generated -NoNewline
    $env:APP_SECRET = $generated
  }
}

$pglitePkgDir = Join-Path $appDir 'node_modules\@electric-sql\pglite-socket'
$pgliteCli = (& $nodeBin -e "const pkg = require(process.argv[1]); const b = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin['pglite-server']; console.log(require('path').resolve(process.argv[2], b));" (Join-Path $pglitePkgDir 'package.json') $pglitePkgDir).Trim()
if (-not $pgliteCli -or -not (Test-Path $pgliteCli)) {
  Write-Error "Could not locate @electric-sql/pglite-socket server entrypoint in $pglitePkgDir."
  exit 1
}

Write-Host "[portable-lan] Starting embedded PGlite Postgres on 127.0.0.1:$dbPort ($pgliteDir)..." -ForegroundColor Cyan
# Explicitly quote paths so Windows PowerShell 5.1 preserves spaces in user/USB paths.
$pgliteArgString = ('"{0}" "--db={1}" --host=127.0.0.1 --port={2} --max-connections=10' -f $pgliteCli, $pgliteDir, $dbPort)
$pgliteProc = Start-Process -FilePath $nodeBin -ArgumentList $pgliteArgString -PassThru -NoNewWindow

try {
  $ready = $false
  for ($i = 0; $i -lt 30; $i++) {
    if ($pgliteProc.HasExited) {
      throw "Embedded PGlite exited unexpectedly with code $($pgliteProc.ExitCode)."
    }
    try {
      $client = New-Object System.Net.Sockets.TcpClient('127.0.0.1', $dbPort)
      $client.Close()
      $ready = $true
      break
    } catch {
      Start-Sleep -Milliseconds 500
    }
  }
  if (-not $ready) {
    throw "Timed out waiting for embedded PGlite on 127.0.0.1:$dbPort."
  }

  $env:NODE_ENV = 'production'
  $env:HOSTNAME = '0.0.0.0'
  $env:PORT = "$httpPort"
  $env:ARENA_PROFILE = 'lan-contest'
  $env:ALLOW_INSECURE_LAN_COOKIES = '1'
  $env:DATABASE_PREPARE = 'false'
  $env:LAN_CONTEST_SLUG = $contestSlug
  $env:PXL_NODE_ID = $effectiveNodeId
  $env:PXL_PRIMARY_URL = $primaryUrl
  $env:PXL_NODE_TOKEN = $nodeToken
  $env:DATABASE_URL = "postgres://postgres:postgres@127.0.0.1:$dbPort/postgres"
  $env:DATABASE_POOL_MAX = '1'
  $env:PXL_CAS_DIR = $casDir
  $env:ICPC_STORAGE_DIR = $icpcDir
  $env:IDE_NATIVE_WORKER_POOL = '1'
  $env:NEXT_TELEMETRY_DISABLED = '1'

  Push-Location $appDir
  try {
    Write-Host "[portable-lan] Running Drizzle database migrations..." -ForegroundColor Cyan
    & $nodeBin 'scripts\migrate.mjs'
    if ($LASTEXITCODE -ne 0) { throw "Database migration failed." }

    $lanIp = '127.0.0.1'
    try {
      $route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object RouteMetric | Select-Object -First 1
      if ($route) {
        $addr = Get-NetIPAddress -InterfaceIndex $route.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue |
          Where-Object { $_.IPAddress -notlike '169.254.*' -and $_.IPAddress -ne '127.0.0.1' } |
          Select-Object -First 1
        if ($addr) { $lanIp = $addr.IPAddress }
      }
    } catch {}

    Write-Host ""
    Write-Host "================================================================" -ForegroundColor Green
    Write-Host " PXL Slim LAN Arena (Zero-Docker Portable Mode) is starting!" -ForegroundColor Green
    Write-Host "   Local URL:   http://${lanIp}:${httpPort}/icpc/${contestSlug}"
    Write-Host "   Health:      http://127.0.0.1:${httpPort}/api/health"
    Write-Host "   Workers:     -Arenas `"http://${lanIp}:${httpPort}`""
    Write-Host "   Data Dir:    $dataRoot"
    Write-Host "================================================================" -ForegroundColor Green
    Write-Host ""

    & $nodeBin 'server.js'
  } finally {
    Pop-Location
  }
} finally {
  if ($pgliteProc -and -not $pgliteProc.HasExited) {
    Write-Host "[portable-lan] Stopping embedded PGlite database cleanly..." -ForegroundColor Yellow
    Stop-Process -Id $pgliteProc.Id -ErrorAction SilentlyContinue
  }
}
