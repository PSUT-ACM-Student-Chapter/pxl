<#
.SYNOPSIS
  Zero-Docker PC^2 9.10.0 launcher for Windows (auto-downloads, SHA256-verifies, and extracts PC^2 + WTI).

.DESCRIPTION
  Connects a Windows PC to your VPS pc2-server (over Tailscale/VPN/LAN) OR runs a full offline PC^2 stack locally.
  Modes:
    admin  - Launch native PC^2 Admin / Judge GUI connected to VPS pc2-server.
    wti    - Run local Web Team Interface on http://<lan-ip>:8080 bridged to VPS pc2-server
             (lets lab students connect over LAN even if psutacm.com domains are not whitelisted!).
    judge  - Run native headless auto-judge connected to VPS pc2-server.
    local  - Run a full offline PC^2 stack (server + WTI + admin + judge) on this Windows PC.

.EXAMPLE
  .\infra\pc2\pc2-native.ps1 -Mode admin
.EXAMPLE
  .\infra\pc2\pc2-native.ps1 -Mode wti -ScoreboardPassword "your-sb-pass"
.EXAMPLE
  .\infra\pc2\pc2-native.ps1 -Mode judge -JudgeLogin judge2 -JudgePassword "your-judge-pass"
.EXAMPLE
  .\infra\pc2\pc2-native.ps1 -Mode local -ContestPassword "strong-contest-pass"
#>

[CmdletBinding()]
param(
  [ValidateSet("admin", "wti", "judge", "local")]
  [string]$Mode = "admin",

  [string]$ServerHost = $(if ($env:PC2_SERVER_HOST) { $env:PC2_SERVER_HOST } else { "pc2-server" }),
  [int]$ServerPort = $(if ($env:PC2_SERVER_PORT) { [int]$env:PC2_SERVER_PORT } else { 50002 }),
  [string]$LocalRmiHost = $env:LOCAL_RMI_HOST,
  [string]$LanIp = $env:LAN_IP,
  [int]$WtiPort = 8080,

  [string]$ScoreboardAccount = $(if ($env:WTI_SCOREBOARD_ACCOUNT) { $env:WTI_SCOREBOARD_ACCOUNT } else { "scoreboard2" }),
  [string]$ScoreboardPassword = $(if ($env:WTI_SCOREBOARD_PASSWORD) { $env:WTI_SCOREBOARD_PASSWORD } else { "scoreboard2" }),

  [string]$JudgeLogin = $(if ($env:PC2_JUDGE_LOGIN) { $env:PC2_JUDGE_LOGIN } else { "judge2" }),
  [string]$JudgePassword = $(if ($env:PC2_JUDGE_PASSWORD) { $env:PC2_JUDGE_PASSWORD } else { "" }),

  [string]$ContestPassword = $(if ($env:PC2_CONTEST_PASSWORD) { $env:PC2_CONTEST_PASSWORD } else { "change-me-local-contest" }),
  [string]$TsAuthKey = $env:TS_AUTHKEY,
  [string]$ArchivePath = $env:PC2_ARCHIVE,
  [string]$InstallDir = $(if ($env:PC2_HOME) { $env:PC2_HOME } else { Join-Path $env:LOCALAPPDATA "pxl-pc2-9.10.0" })
)

$ErrorActionPreference = "Stop"

$Pc2Version = "9.10.0-7065"
$Pc2DirName = "pc2-9.10.0"
$Pc2Sha256  = "ab60258228381cd24e766234d1e4cccdddf8b20fe2ba5785e95d1efc5af92392"
$Pc2Url     = "https://github.com/pc2ccs/builds/releases/download/v$Pc2Version/pc2-$Pc2Version.tar.gz"
$WtiArchive = "WebTeamInterface-1.1-7065.tar.gz"
$WtiDirName = "WebTeamInterface-1.1"

function Write-Utf8NoBom([string]$Path, [string]$Content) {
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  $normalized = $Content -replace "`r`n", "`n"
  [System.IO.File]::WriteAllText($Path, $normalized, $utf8NoBom)
}

function Assert-Java {
  if (-not (Get-Command java -ErrorAction SilentlyContinue)) {
    Write-Error "Java 17+ is required. Install with: winget install EclipseAdoptium.Temurin.17.JDK"
    exit 1
  }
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
      Write-Host "[pc2-native] Tailscale not found - installing via winget..."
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
    Write-Host "[pc2-native] Connecting to Tailscale (sign in in the browser window that opens)..."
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

function Ensure-Pc2Installed {
  $pc2Root = Join-Path $InstallDir "pc2"
  $wtiRoot = Join-Path $InstallDir "wti"
  if ((Test-Path (Join-Path $pc2Root "lib")) -and (Test-Path (Join-Path $wtiRoot "WebTeamInterface-1.1.jar"))) {
    return
  }

  if (-not (Get-Command tar -ErrorAction SilentlyContinue)) {
    Write-Error "Built-in tar.exe is required (Windows 10 build 17063+ / Windows 11)."
    exit 1
  }

  New-Item -ItemType Directory -Force -Path $pc2Root, $wtiRoot | Out-Null
  $scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
  $localCandidates = @(
    $ArchivePath,
    (Join-Path $scriptDir "pc2-$Pc2Version.tar.gz"),
    (Join-Path $scriptDir "cache\pc2-$Pc2Version.tar.gz")
  ) | Where-Object { $_ -and (Test-Path $_) }
  $localArchive = $localCandidates | Select-Object -First 1

  $tmpTar = $null
  $tarToUse = $null

  try {
    if ($localArchive) {
      Write-Host "[pc2-native] Using pre-cached offline archive: $localArchive"
      $tarToUse = $localArchive
    } else {
      $tmpTar = Join-Path ([System.IO.Path]::GetTempPath()) "pc2-$Pc2Version.tar.gz"
      Write-Host "[pc2-native] Downloading PC^2 v$Pc2Version..."
      [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
      Invoke-WebRequest -Uri $Pc2Url -OutFile $tmpTar -UseBasicParsing
      $tarToUse = $tmpTar
    }

    Write-Host "[pc2-native] Verifying SHA256..."
    $hash = (Get-FileHash -Path $tarToUse -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($hash -ne $Pc2Sha256) {
      throw "SHA256 mismatch! Expected $Pc2Sha256, got $hash"
    }

    Write-Host "[pc2-native] Extracting PC^2 into $pc2Root..."
    & tar -xzf $tarToUse -C $pc2Root --strip-components=1 $Pc2DirName
    if ($LASTEXITCODE -ne 0) { throw "Failed to extract PC^2 archive." }

    $wtiTarPath = Join-Path $pc2Root "projects\$WtiArchive"
    Write-Host "[pc2-native] Extracting WTI into $wtiRoot..."
    & tar -xzf $wtiTarPath -C $wtiRoot --strip-components=1 $WtiDirName
    if ($LASTEXITCODE -ne 0) { throw "Failed to extract WTI archive." }

    Write-Host "[pc2-native] PC^2 + WTI ready at $InstallDir"
  } finally {
    if ($tmpTar -and (Test-Path $tmpTar)) { Remove-Item -Force $tmpTar }
  }
}

Assert-Java
Ensure-Pc2Installed

$pc2Root = Join-Path $InstallDir "pc2"
$wtiRoot = Join-Path $InstallDir "wti"
$pc2Cp   = Join-Path $pc2Root "lib\*"

if ($Mode -eq "local") {
  $hostLan = Get-LanIpv4
  $dataDir = Join-Path $InstallDir "local-data"
  $judgeDir = Join-Path $InstallDir "local-judge"
  New-Item -ItemType Directory -Force -Path $dataDir, $judgeDir | Out-Null

  Write-Utf8NoBom (Join-Path $dataDir "pc2v9.ini") @"
[client]
server=127.0.0.1:$ServerPort

[server]
wtiport=$WtiPort
wtiwsName=/websocket
"@

  Write-Utf8NoBom (Join-Path $wtiRoot "pc2v9.ini") @"
[client]
server=127.0.0.1:$ServerPort

[server]
wtiport=$WtiPort
wtiwsName=/websocket
wtiscoreboardaccount=$ScoreboardAccount
wtiscoreboardpassword=$ScoreboardPassword
"@

  Write-Utf8NoBom (Join-Path $wtiRoot "WebContent\WTI-UI\assets\appconfig.json") @"
{
  "baseUrl": "http://${hostLan}:${WtiPort}/api",
  "websocketUrl": "ws://${hostLan}:${WtiPort}/websocket/WTISocket"
}
"@

  Write-Utf8NoBom (Join-Path $judgeDir "pc2v9.ini") @"
[client]
server=127.0.0.1:$ServerPort
"@

  Write-Host "[pc2-native] Starting local pc2-server on 127.0.0.1:$ServerPort..."
  Start-Process -FilePath "java" -WorkingDirectory $dataDir -ArgumentList @(
    "-Djdk.crypto.KeyAgreement.legacyKDF=true",
    "-Djava.rmi.server.hostname=127.0.0.1",
    "-Xms256M", "-Xmx1G",
    "-cp", $pc2Cp,
    "edu.csus.ecs.pc2.Starter",
    "--server", "--nogui",
    "--login", "site1", "--password", "site1",
    "--contestpassword", $ContestPassword
  )

  Write-Host "[pc2-native] Waiting for 127.0.0.1:$ServerPort..."
  $ready = $false
  for ($i = 0; $i -lt 30; $i++) {
    try {
      $tcp = New-Object System.Net.Sockets.TcpClient("127.0.0.1", $ServerPort)
      $tcp.Close()
      $ready = $true
      break
    } catch {
      Start-Sleep -Seconds 1
    }
  }
  if (-not $ready) { throw "Timed out waiting for local pc2-server on port $ServerPort." }

  Write-Host "[pc2-native] Starting local WTI on http://${hostLan}:${WtiPort}..."
  Start-Process -FilePath "java" -WorkingDirectory $wtiRoot -ArgumentList @(
    "-Djdk.crypto.KeyAgreement.legacyKDF=true",
    "-Djava.rmi.server.hostname=127.0.0.1",
    "-Xms64M", "-Xmx512M",
    "-jar", "WebTeamInterface-1.1.jar"
  )

  Write-Host "[pc2-native] Starting local PC^2 Admin GUI..."
  Start-Process -FilePath "java" -WorkingDirectory $dataDir -ArgumentList @(
    "-Djdk.crypto.KeyAgreement.legacyKDF=true",
    "-Djava.rmi.server.hostname=127.0.0.1",
    "-Xms64M", "-Xmx512M",
    "-cp", $pc2Cp,
    "edu.csus.ecs.pc2.Starter"
  )

  Write-Host ""
  Write-Host "[pc2-native] Local offline PC^2 stack started!"
  Write-Host "  Students (WTI):  http://${hostLan}:${WtiPort}"
  Write-Host "  Admin GUI:       opened on desktop (default: administrator1 / administrator1)"
  Write-Host "  Note: Create scoreboard Account Id 2 ($ScoreboardAccount) in Admin, then restart WTI if needed."
  exit 0
}

# Remote modes (admin / wti / judge) connecting to VPS pc2-server
if (-not $ServerHost) {
  Write-Error "Provide -ServerHost <pc2-server-ip> (or set PC2_SERVER_HOST)."
  exit 1
}

$rmiIp = Get-TailscaleIp
if (-not $rmiIp) {
  Write-Error "Could not detect Tailscale IPv4. Pass -LocalRmiHost <your-vpn-or-lan-ip>."
  exit 1
}

Write-Host "[pc2-native] Mode: $Mode | Server: ${ServerHost}:${ServerPort} | Local RMI IP: $rmiIp"

switch ($Mode) {
  "admin" {
    $workDir = Join-Path $InstallDir "work-admin"
    New-Item -ItemType Directory -Force -Path $workDir | Out-Null
    Write-Utf8NoBom (Join-Path $workDir "pc2v9.ini") @"
[client]
server=${ServerHost}:${ServerPort}
"@
    Push-Location $workDir
    try {
      & java `
        "-Djdk.crypto.KeyAgreement.legacyKDF=true" `
        "-Djava.rmi.server.hostname=$rmiIp" `
        "-Xms64M" "-Xmx512M" `
        "-cp" $pc2Cp `
        "edu.csus.ecs.pc2.Starter"
    } finally {
      Pop-Location
    }
  }

  "wti" {
    $hostLan = Get-LanIpv4
    Write-Utf8NoBom (Join-Path $wtiRoot "pc2v9.ini") @"
[client]
server=${ServerHost}:${ServerPort}

[server]
wtiport=$WtiPort
wtiwsName=/websocket
wtiscoreboardaccount=$ScoreboardAccount
wtiscoreboardpassword=$ScoreboardPassword
"@
    Write-Utf8NoBom (Join-Path $wtiRoot "WebContent\WTI-UI\assets\appconfig.json") @"
{
  "baseUrl": "http://${hostLan}:${WtiPort}/api",
  "websocketUrl": "ws://${hostLan}:${WtiPort}/websocket/WTISocket"
}
"@
    Write-Host "[pc2-native] Starting local WTI bridge -> VPS ${ServerHost}:${ServerPort}"
    Write-Host "[pc2-native] Lab students open: http://${hostLan}:${WtiPort}"
    Push-Location $wtiRoot
    try {
      & java `
        "-Djdk.crypto.KeyAgreement.legacyKDF=true" `
        "-Djava.rmi.server.hostname=$rmiIp" `
        "-Xms64M" "-Xmx512M" `
        "-jar" "WebTeamInterface-1.1.jar"
    } finally {
      Pop-Location
    }
  }

  "judge" {
    if (-not $JudgePassword) {
      Write-Error "Provide -JudgePassword <password> (matching $JudgeLogin in PC^2 Admin)."
      exit 1
    }
    $workDir = Join-Path $InstallDir "work-judge-$JudgeLogin"
    New-Item -ItemType Directory -Force -Path $workDir | Out-Null
    Write-Utf8NoBom (Join-Path $workDir "pc2v9.ini") @"
[client]
server=${ServerHost}:${ServerPort}
"@
    Write-Host "[pc2-native] Starting native auto-judge ($JudgeLogin) -> ${ServerHost}:${ServerPort}..."
    Push-Location $workDir
    try {
      & java `
        "-Djdk.crypto.KeyAgreement.legacyKDF=true" `
        "-Djava.rmi.server.hostname=$rmiIp" `
        "-Xms64M" "-Xmx512M" `
        "-cp" $pc2Cp `
        "edu.csus.ecs.pc2.Starter" `
        "--nogui" "--login" $JudgeLogin "--password" $JudgePassword
    } finally {
      Pop-Location
    }
  }
}
