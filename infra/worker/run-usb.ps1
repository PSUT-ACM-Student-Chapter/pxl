<#
.SYNOPSIS
  Portable zero-Docker, zero-WSL2 Windows launcher for pxl-worker.exe (USB-runnable).
.DESCRIPTION
  Runs the native Windows pxl-worker-windows-amd64.exe binary directly without WSL2, Docker,
  or Administrator privileges. Copies the binary to %LOCALAPPDATA%\pxl-worker-usb first so
  USB disconnects or removable-drive policies don't interrupt runs, auto-detects lab compilers
  (g++ / MinGW / CodeBlocks / Python / Java) plus any ./toolchain folder on the USB stick,
  and loads optional pxl-worker.env sitting next to this script.
.EXAMPLE
  .\run-usb.ps1 -Command doctor
.EXAMPLE
  .\run-usb.ps1 -Arenas "https://arena.psutacm.com" -Token "pxl_wrk_..." -Name "Lab301-Win01" -Pool "official" -Slots 2
#>
param(
  [ValidateSet('join', 'doctor', 'calibrate', 'cas-proxy', 'version')]
  [string]$Command = 'join',
  [string]$Arenas = '',
  [string]$Token = '',
  [string]$Name = '',
  [ValidateSet('', 'reference', 'official', 'ide', 'emergency')]
  [string]$Pool = '',
  [int]$Slots = 0,
  [string]$CasDir = '',
  [string]$Upstream = '',
  [string]$Listen = '0.0.0.0:8090'
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path

# Load optional pxl-worker.env next to this script (without overwriting explicit env vars).
$envFile = Join-Path $scriptDir 'pxl-worker.env'
if (Test-Path $envFile) {
  foreach ($line in Get-Content $envFile) {
    $trimmed = $line.Trim()
    if (-not $trimmed -or $trimmed.StartsWith('#')) { continue }
    if ($trimmed -match '^(PXL_[A-Z0-9_]+)\s*=\s*(.*)$') {
      $k = $Matches[1]
      $v = $Matches[2].Trim()
      if ($v.Length -ge 2 -and (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'")))) {
        $v = $v.Substring(1, $v.Length - 2)
      }
      if (-not [Environment]::GetEnvironmentVariable($k)) {
        [Environment]::SetEnvironmentVariable($k, $v, 'Process')
      }
    }
  }
}

# Detect optional USB-bundled portable toolchain folder and resolve relative PXL_TOOLCHAIN_DIR against scriptDir
$usbToolchain = Join-Path $scriptDir 'toolchain'
if (-not $env:PXL_TOOLCHAIN_DIR -and (Test-Path $usbToolchain)) {
  $env:PXL_TOOLCHAIN_DIR = $usbToolchain
} elseif ($env:PXL_TOOLCHAIN_DIR -and -not [System.IO.Path]::IsPathRooted($env:PXL_TOOLCHAIN_DIR)) {
  $resolvedToolchain = Join-Path $scriptDir $env:PXL_TOOLCHAIN_DIR
  if (Test-Path $resolvedToolchain) {
    $env:PXL_TOOLCHAIN_DIR = (Resolve-Path $resolvedToolchain).Path
  }
}

# Locate native Windows worker binary
$candidates = @(
  (Join-Path $scriptDir 'pxl-worker-windows-amd64.exe'),
  (Join-Path $scriptDir 'bin\pxl-worker-windows-amd64.exe'),
  (Join-Path $scriptDir 'pxl-worker.exe')
)
$srcBin = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $srcBin) {
  Write-Error "Could not find pxl-worker-windows-amd64.exe next to run-usb.ps1. Download pxl-worker-usb-kit.zip from GitHub Releases."
  exit 1
}

# Copy to local AppData (or Temp) using a hash-suffixed filename so concurrent commands (e.g. doctor + join) never hit sharing violations.
$localBase = if ($env:LOCALAPPDATA) { $env:LOCALAPPDATA } else { $env:TEMP }
$runDir = Join-Path $localBase 'pxl-worker-usb'
New-Item -ItemType Directory -Force -Path $runDir | Out-Null
$fullHash = (Get-FileHash -Path $srcBin -Algorithm SHA256).Hash.ToLowerInvariant()
$srcHash = $fullHash.Substring(0, 12)
$runBin = Join-Path $runDir "pxl-worker-$srcHash.exe"
if (-not (Test-Path $runBin)) {
  $tmpBin = Join-Path $runDir "pxl-worker-$PID-$(Get-Random).tmp"
  Copy-Item -Force -Path $srcBin -Destination $tmpBin
  try {
    Move-Item -Force -Path $tmpBin -Destination $runBin
  } catch {
    if (Test-Path $tmpBin) { Remove-Item -Force -Path $tmpBin -ErrorAction SilentlyContinue }
    if (-not (Test-Path $runBin) -or ((Get-FileHash -Path $runBin -Algorithm SHA256).Hash.ToLowerInvariant() -ne $fullHash)) {
      throw
    }
  }
}

if ($Arenas) { $env:PXL_ARENAS = $Arenas }
if ($Token) { $env:PXL_WORKER_TOKEN = $Token }
if ($Name) { $env:PXL_WORKER_NAME = $Name }
if ($Pool) { $env:PXL_WORKER_POOL = $Pool }
if ($Slots -gt 0) { $env:PXL_WORKER_SLOTS = "$Slots" }
if ($CasDir) { $env:PXL_CAS_DIR = $CasDir }
if (-not $env:PXL_CAS_DIR) {
  $env:PXL_CAS_DIR = Join-Path $localBase 'pxl-cas'
}

switch ($Command) {
  'doctor' {
    & $runBin doctor --cas-dir $env:PXL_CAS_DIR
    exit $LASTEXITCODE
  }
  'calibrate' {
    & $runBin calibrate
    exit $LASTEXITCODE
  }
  'version' {
    & $runBin version
    exit $LASTEXITCODE
  }
  'cas-proxy' {
    $up = if ($Upstream) { $Upstream } else { $env:PXL_UPSTREAM }
    if (-not $up) {
      Write-Error "Specify -Upstream 'https://arena.psutacm.com' (or set PXL_UPSTREAM)."
      exit 2
    }
    & $runBin cas-proxy --upstream $up --listen $Listen --cas-dir "$($env:PXL_CAS_DIR)-proxy"
    exit $LASTEXITCODE
  }
  'join' {
    if (-not $env:PXL_ARENAS -or -not $env:PXL_WORKER_TOKEN) {
      Write-Host "[pxl-usb] Tip: pass -Arenas and -Token (or fill in pxl-worker.env next to this script)." -ForegroundColor Yellow
      Write-Host "[pxl-usb] Running 'pxl-worker doctor' to check compilers on this Windows PC..." -ForegroundColor Cyan
      & $runBin doctor --cas-dir $env:PXL_CAS_DIR
      exit $LASTEXITCODE
    }
    Write-Host "[pxl-usb] Starting native Windows pxl-worker (zero WSL2, zero Docker, --isolation process)..." -ForegroundColor Cyan
    & $runBin join --isolation process
    exit $LASTEXITCODE
  }
}
