<#
.SYNOPSIS
  One-command offline / lab-LAN PC^2 Docker stack launcher for Windows (no external domains or internet required).

.EXAMPLE
  .\infra\pc2\start-local.ps1
.EXAMPLE
  .\infra\pc2\start-local.ps1 -LanIp 192.168.1.50
.EXAMPLE
  .\infra\pc2\start-local.ps1 -Action stop
#>

[CmdletBinding()]
param(
  [ValidateSet("start", "stop")]
  [string]$Action = "start",

  [string]$LanIp = $env:LAN_IP
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RawBase   = "https://raw.githubusercontent.com/PSUT-ACM-Student-Chapter/pxl/main/infra/pc2"

if (Test-Path (Join-Path $ScriptDir "docker-compose.yml")) {
  $WorkDir = $ScriptDir
} else {
  $WorkDir = Join-Path $env:LOCALAPPDATA "pxl-pc2-docker"
  New-Item -ItemType Directory -Force -Path $WorkDir | Out-Null
  if ($Action -eq "start") {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Write-Host "[pc2-local] Fetching PC^2 Docker files into $WorkDir..."
    foreach ($f in @("docker-compose.yml", "docker-compose.local.yml", "Dockerfile", "entrypoint.sh", ".env.example")) {
      Invoke-WebRequest -UseBasicParsing -Uri "$RawBase/$f" -OutFile (Join-Path $WorkDir $f)
    }
  }
}

$ComposeMain  = Join-Path $WorkDir "docker-compose.yml"
$ComposeLocal = Join-Path $WorkDir "docker-compose.local.yml"

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Write-Error "Docker Desktop is required. For zero-Docker offline mode, run .\infra\pc2\pc2-native.ps1 -Mode local"
  exit 1
}

if ($Action -eq "stop") {
  if (Test-Path $ComposeMain) {
    docker compose -f $ComposeMain -f $ComposeLocal down
    Write-Host "[pc2-local] Stopped local PC^2 Docker stack (contest volumes preserved)."
  } else {
    Write-Host "[pc2-local] No local PC^2 stack directory found at $WorkDir."
  }
  exit 0
}

function Get-LanIpv4 {
  if ($LanIp) { return $LanIp }
  try {
    $route = Get-NetRoute -DestinationPrefix "0.0.0.0/0" -ErrorAction SilentlyContinue |
      Sort-Object RouteMetric | Select-Object -First 1
    if ($route) {
      $addr = Get-NetIPAddress -InterfaceIndex $route.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.IPAddress -notlike "169.254.*" -and $_.IPAddress -ne "127.0.0.1" } |
        Select-Object -First 1
      if ($addr) { return $addr.IPAddress }
    }
  } catch {}
  return "127.0.0.1"
}

$hostLan = Get-LanIpv4
$envFile = Join-Path $WorkDir ".env"
if (-not (Test-Path $envFile)) {
  Copy-Item (Join-Path $WorkDir ".env.example") $envFile
  Write-Host "[pc2-local] Created $envFile from .env.example - change default passwords before a real contest!"
}

$lines = Get-Content -Path $envFile
$replaced = $false
$updated = foreach ($line in $lines) {
  if ($line -match "^WTI_PUBLIC_URL=") {
    $replaced = $true
    "WTI_PUBLIC_URL=http://${hostLan}:8080"
  } else {
    $line
  }
}
if (-not $replaced) {
  $updated += "WTI_PUBLIC_URL=http://${hostLan}:8080"
}
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($envFile, (($updated -join "`n") + "`n"), $utf8NoBom)

Write-Host "[pc2-local] Starting offline/LAN PC^2 Docker stack on $hostLan..."
docker compose --env-file $envFile -f $ComposeMain -f $ComposeLocal up -d --build

Write-Host ""
Write-Host "[pc2-local] PC^2 is starting up! No external domain whitelisting needed:"
Write-Host "  Students (WTI):  http://${hostLan}:8080"
Write-Host "  Admin (noVNC):   http://localhost:6080  (LAN: http://${hostLan}:6080)"
Write-Host "  Files manager:   http://localhost:8081  (LAN: http://${hostLan}:8081)"
Write-Host ""
Write-Host "  Stop afterwards: .\infra\pc2\start-local.ps1 -Action stop"
