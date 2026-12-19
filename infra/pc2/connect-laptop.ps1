<#
.SYNOPSIS
  Docker-based PC^2 VPS connector for Windows (Docker Desktop).
  Attaches a Windows PC to your VPS pc2-server over Tailscale/VPN/LAN as a local WTI bridge or burst auto-judge(s).

.EXAMPLE
  # Local Docker Admin GUI (http://localhost:6080) -> VPS pc2-server:
  .\infra\pc2\connect-laptop.ps1 -Mode admin -VncPassword "pc2adm99"
.EXAMPLE
  # Local WTI bridge on http://<lan-ip>:8080 -> VPS pc2-server (students don't need whitelisted domains):
  .\infra\pc2\connect-laptop.ps1 -Mode wti -ScoreboardPassword "your-sb-pass"
.EXAMPLE
  # Attach 2 Docker burst auto-judges (judge2 & judge3) -> VPS pc2-server:
  .\infra\pc2\connect-laptop.ps1 -Mode judge -JudgePassword "your-judge-pass" -Workers 2
.EXAMPLE
  # Stop & remove local PC^2 connector containers:
  .\infra\pc2\connect-laptop.ps1 -Mode stop
#>

[CmdletBinding()]
param(
  [ValidateSet("admin", "wti", "judge", "stop")]
  [string]$Mode = "admin",

  [string]$ServerHost = $(if ($env:PC2_SERVER_HOST) { $env:PC2_SERVER_HOST } else { "pc2-server" }),
  [int]$ServerPort = $(if ($env:PC2_SERVER_PORT) { [int]$env:PC2_SERVER_PORT } else { 50002 }),
  [string]$LocalRmiHost = $env:LOCAL_RMI_HOST,
  [string]$LanIp = $env:LAN_IP,
  [int]$WtiPort = 8080,

  [string]$VncPassword = $(if ($env:VNC_PASSWORD) { $env:VNC_PASSWORD } else { "pc2adm99" }),
  [string]$VncResolution = $(if ($env:VNC_RESOLUTION) { $env:VNC_RESOLUTION } else { "1366x800" }),

  [string]$ScoreboardAccount = $(if ($env:WTI_SCOREBOARD_ACCOUNT) { $env:WTI_SCOREBOARD_ACCOUNT } else { "scoreboard2" }),
  [string]$ScoreboardPassword = $(if ($env:WTI_SCOREBOARD_PASSWORD) { $env:WTI_SCOREBOARD_PASSWORD } else { "scoreboard2" }),

  [string]$JudgePassword = $env:PC2_JUDGE_PASSWORD,
  [int]$Workers = 1,
  [int]$JudgeStartId = 2,
  [string]$TsAuthKey = $env:TS_AUTHKEY
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Pc2Version = "9.10.0-7065"

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Write-Error "Docker Desktop is required. For zero-Docker usage, run .\infra\pc2\pc2-native.ps1 instead."
  exit 1
}

if ($Mode -eq "stop") {
  $ids = docker ps -aq --filter "name=^pxl-pc2-laptop-"
  if ($ids) {
    docker rm -f $ids | Out-Null
    Write-Host "[pc2-docker] Stopped and removed local PC^2 laptop containers."
  } else {
    Write-Host "[pc2-docker] No running local PC^2 laptop containers found."
  }
  exit 0
}

if (-not $ServerHost) {
  Write-Error "Provide -ServerHost <pc2-server-ip> (or set PC2_SERVER_HOST)."
  exit 1
}

function Resolve-TailscaleExe {
  $cmd = Get-Command tailscale -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  $defaultPath = Join-Path $env:ProgramFiles "Tailscale\tailscale.exe"
  if (Test-Path $defaultPath) { return $defaultPath }
  return $null
}

function Read-TailscaleIp([string]$TsExe) {
  $prev = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $out = (& $TsExe ip -4 2>$null | Select-Object -First 1)
    if ($LASTEXITCODE -eq 0 -and $out) { return $out.Trim() }
    return $null
  } finally {
    $ErrorActionPreference = $prev
  }
}

function Get-TailscaleIp {
  if ($LocalRmiHost) { return $LocalRmiHost }

  $tsExe = Resolve-TailscaleExe
  if (-not $tsExe) {
    if (Get-Command winget -ErrorAction SilentlyContinue) {
      Write-Host "[pc2-docker] Tailscale not found - installing via winget..."
      & winget install --id Tailscale.Tailscale -e --accept-source-agreements --accept-package-agreements
      $tsExe = Resolve-TailscaleExe
    }
    if (-not $tsExe) {
      Write-Error "Tailscale is required (or pass -LocalRmiHost <ip>). Install from https://tailscale.com/download/windows"
      exit 1
    }
  }

  $ip = Read-TailscaleIp $tsExe
  if (-not $ip) {
    Write-Host "[pc2-docker] Connecting to Tailscale (sign in in the browser window that opens)..."
    if ($TsAuthKey) {
      & $tsExe up --auth-key=$TsAuthKey
    } else {
      & $tsExe up
    }
    for ($i = 0; $i -lt 15; $i++) {
      $ip = Read-TailscaleIp $tsExe
      if ($ip) { break }
      Start-Sleep -Seconds 1
    }
  }

  return $ip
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

$rmiIp = Get-TailscaleIp
if (-not $rmiIp) {
  Write-Error "Could not detect Tailscale IPv4. Pass -LocalRmiHost <your-vpn-or-lan-ip>."
  exit 1
}

$BuildContext = if (Test-Path (Join-Path $ScriptDir "Dockerfile")) {
  $ScriptDir
} else {
  "https://github.com/PSUT-ACM-Student-Chapter/pxl.git#main:infra/pc2"
}

if ($Mode -eq "admin") {
  $image = "pxl-pc2-admin:$Pc2Version"
  Write-Host "[pc2-docker] Building/verifying $image from $BuildContext..."
  docker build --target admin -t $image $BuildContext
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  docker rm -f pxl-pc2-laptop-admin 2>$null | Out-Null
  docker run -d `
    --name pxl-pc2-laptop-admin `
    --restart unless-stopped `
    --init `
    --network host `
    --cap-drop ALL `
    -e PC2_SERVER_HOST=$ServerHost `
    -e PC2_SERVER_PORT=$ServerPort `
    -e PC2_ADMIN_RMI_HOST=$rmiIp `
    -e VNC_PASSWORD=$VncPassword `
    -e VNC_RESOLUTION=$VncResolution `
    $image | Out-Null

  Write-Host "[pc2-docker] Local PC^2 Admin running -> VPS ${ServerHost}:${ServerPort}"
  Write-Host "[pc2-docker] Open in browser: http://localhost:6080  (VNC password: first 8 chars of VncPassword)"
  Write-Host "[pc2-docker] Stop afterwards: .\infra\pc2\connect-laptop.ps1 -Mode stop"
  exit 0
}

if ($Mode -eq "wti") {
  $hostLan = Get-LanIpv4
  $image = "pxl-pc2-wti:$Pc2Version"
  Write-Host "[pc2-docker] Building/verifying $image from $BuildContext..."
  docker build --target wti -t $image $BuildContext
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  docker rm -f pxl-pc2-laptop-wti 2>$null | Out-Null
  docker run -d `
    --name pxl-pc2-laptop-wti `
    --restart unless-stopped `
    --network host `
    --cap-drop ALL `
    -e PC2_SERVER_HOST=$ServerHost `
    -e PC2_SERVER_PORT=$ServerPort `
    -e PC2_WTI_RMI_HOST=$rmiIp `
    -e WTI_PUBLIC_URL="http://${hostLan}:${WtiPort}" `
    -e WTI_SCOREBOARD_ACCOUNT=$ScoreboardAccount `
    -e WTI_SCOREBOARD_PASSWORD=$ScoreboardPassword `
    $image | Out-Null

  Write-Host "[pc2-docker] Local WTI bridge running -> VPS ${ServerHost}:${ServerPort}"
  Write-Host "[pc2-docker] Lab students open: http://${hostLan}:${WtiPort}"
  Write-Host "[pc2-docker] Note: On Docker Desktop for Windows, enable Settings -> Resources -> Network -> 'Enable host networking' (or use pc2-native.ps1 -Mode wti)."
  exit 0
}

if (-not $JudgePassword) {
  Write-Error "Provide -JudgePassword <password> (matching judgeN in PC^2 Admin)."
  exit 1
}

$judgeImage = "pxl-pc2-judge:$Pc2Version"
Write-Host "[pc2-docker] Building/verifying $judgeImage from $BuildContext..."
docker build --target judge -t $judgeImage $BuildContext
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

for ($offset = 0; $offset -lt $Workers; $offset++) {
  $id = $JudgeStartId + $offset
  $name = "pxl-pc2-laptop-judge-$id"
  $login = "judge$id"
  docker rm -f $name 2>$null | Out-Null
  docker run -d `
    --name $name `
    --restart unless-stopped `
    --network host `
    --read-only `
    --cap-drop ALL `
    --security-opt no-new-privileges:true `
    --cpus 1.0 `
    --memory 1g `
    --pids-limit 128 `
    --tmpfs /work:rw,exec,nosuid,nodev,size=512m,uid=1000,gid=1000 `
    --tmpfs /tmp:rw,exec,nosuid,nodev,size=256m `
    -e PC2_SERVER_HOST=$ServerHost `
    -e PC2_SERVER_PORT=$ServerPort `
    -e PC2_JUDGE_RMI_HOST=$rmiIp `
    -e PC2_JUDGE_LOGIN=$login `
    -e PC2_JUDGE_PASSWORD=$JudgePassword `
    $judgeImage | Out-Null
  Write-Host "[pc2-docker] Started $name (login: $login)"
}

Write-Host "[pc2-docker] All $Workers burst PC^2 judge(s) running. Stop with: .\infra\pc2\connect-laptop.ps1 -Mode stop"
