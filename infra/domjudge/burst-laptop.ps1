<#
.SYNOPSIS
  One-command burst DOMjudge judgehost launcher for Windows (Docker Desktop + WSL 2).

.DESCRIPTION
  Supports two zero-friction modes:
    1. Committee Tailscale mode (`-TsAuthKey`, ZERO Tailscale install & ZERO VPS SSH needed):
       Runs a tiny ephemeral `tailscale/tailscale:stable` container inside Docker Desktop,
       resolves `pxl-domserver` over your tailnet, and attaches N burst judgehosts.
       `-Action stop` cleanly logs out Tailscale and removes all containers.
    2. Lead SSH mode (`-Vps root@YOUR_VPS_IP`):
       Auto-discovers DOMserver IP + `judgehost` password over SSH, manages the background
       SSH tunnel automatically, and remembers `-Vps` for zero-argument future runs.

  (Advanced: pass `-DomserverUrl` directly if your machine is already on Tailscale/WireGuard.)

.EXAMPLE
  # Committee laptop (Docker-only, zero Tailscale install, zero VPS SSH):
  .\infra\domjudge\burst-laptop.ps1 -TsAuthKey "tskey-auth-..." -JudgedaemonPassword "..."
.EXAMPLE
  # Lead laptop via SSH (auto-discovers DOMserver & password, remembers VPS):
  .\infra\domjudge\burst-laptop.ps1 -Vps root@YOUR_VPS_IP
.EXAMPLE
  # Check status / stop & clean up (removes judgehosts, logs out Tailscale container, closes SSH tunnel):
  .\infra\domjudge\burst-laptop.ps1 -Action status
  .\infra\domjudge\burst-laptop.ps1 -Action stop
#>

[CmdletBinding()]
param(
  [ValidateSet("start", "stop", "status")]
  [string]$Action = "start",

  [string]$TsAuthKey = $env:TS_AUTHKEY,

  [string]$TsDomserverHost = $(if ($env:TS_DOMSERVER_HOST) { $env:TS_DOMSERVER_HOST } else { "pxl-domserver" }),

  [string]$Vps = $env:DOMJUDGE_VPS,

  [string]$DomserverUrl = $env:DOMSERVER_BASEURL,

  [string]$JudgedaemonPassword = $env:JUDGEDAEMON_PASSWORD,

  [int]$Workers = 0,

  [int]$LocalPort = 18080,

  [string]$Image = "domjudge/judgehost:9.0.2",

  [string]$TailscaleImage = "tailscale/tailscale:stable"
)

$ErrorActionPreference = "Stop"
$ContainerPrefix = "pxl-laptop-judgehost-"
$TsContainerName = "pxl-laptop-tailscale"
$TsSocket = "/var/run/tailscale/tailscaled.sock"
$StateFile = Join-Path $env:LOCALAPPDATA "pxl-domjudge-burst.json"

# Windows PowerShell 5.1 treats native stderr output as a terminating error when
# $ErrorActionPreference = "Stop". Always run docker/ssh via helpers and check $LASTEXITCODE.
function Invoke-Native {
  param(
    [Parameter(Mandatory = $true)]
    [string]$FilePath,
    [Parameter(Mandatory = $true)]
    [string[]]$Arguments,
    [switch]$QuietStderr,
    [string]$StdinText
  )
  $prev = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    if ($PSBoundParameters.ContainsKey("StdinText")) {
      if ($QuietStderr) {
        $StdinText | & $FilePath @Arguments 2>$null
      } else {
        $StdinText | & $FilePath @Arguments
      }
    } else {
      if ($QuietStderr) {
        & $FilePath @Arguments 2>$null
      } else {
        & $FilePath @Arguments
      }
    }
  } finally {
    $ErrorActionPreference = $prev
  }
}

function Read-BurstState {
  if (-not (Test-Path $StateFile)) { return @{} }
  try {
    $raw = Get-Content -Path $StateFile -Raw -ErrorAction Stop
    $obj = ConvertFrom-Json $raw
    $map = @{}
    if ($obj.vps) { $map.vps = [string]$obj.vps }
    if ($obj.localPort) { $map.localPort = [int]$obj.localPort }
    if ($obj.tunnelPid) { $map.tunnelPid = [int]$obj.tunnelPid }
    return $map
  } catch {
    return @{}
  }
}

function Write-BurstState([hashtable]$State) {
  try {
    $json = ConvertTo-Json $State -Compress
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($StateFile, $json, $utf8NoBom)
  } catch {}
}

function Stop-SavedTunnel([hashtable]$State) {
  if (-not $State.tunnelPid) { return $false }
  $stopped = $false
  try {
    $proc = Get-Process -Id $State.tunnelPid -ErrorAction SilentlyContinue
    if ($proc -and $proc.ProcessName -like "ssh*") {
      Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
      $stopped = $true
    }
  } catch {}
  $State.Remove("tunnelPid")
  Write-BurstState $State
  return $stopped
}

function Stop-TailscaleSidecar {
  $tsId = ((Invoke-Native -FilePath "docker" -Arguments @("ps", "-aq", "--filter", "name=^${TsContainerName}$") -QuietStderr) -join "").Trim()
  if (-not $tsId) { return $false }
  Invoke-Native -FilePath "docker" -Arguments @("exec", $TsContainerName, "tailscale", "--socket", $TsSocket, "logout") -QuietStderr | Out-Null
  Invoke-Native -FilePath "docker" -Arguments @("rm", "-f", $TsContainerName) -QuietStderr | Out-Null
  return $true
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Write-Error "Docker Desktop is required. Install Docker Desktop for Windows with the WSL 2 backend enabled."
  exit 1
}

$osType = ((Invoke-Native -FilePath "docker" -Arguments @("info", "--format", "{{.OSType}}") -QuietStderr) -join "").Trim()
if ($LASTEXITCODE -ne 0 -or -not $osType) {
  Write-Error "Docker daemon is not running. Start Docker Desktop first and wait until it shows Running."
  exit 1
}
if ($osType -ne "linux") {
  Write-Error "Docker Desktop is currently in '$osType' container mode. Switch Docker Desktop to Linux containers (WSL 2 backend) and retry."
  exit 1
}

$saved = Read-BurstState

if ($Action -eq "stop") {
  $ids = @(
    Invoke-Native -FilePath "docker" -Arguments @("ps", "-aq", "--filter", "name=^${ContainerPrefix}") -QuietStderr |
      Where-Object { $_ -and $_.Trim() -ne "" }
  )
  if ($ids.Count -gt 0) {
    Invoke-Native -FilePath "docker" -Arguments (@("rm", "-f") + $ids) -QuietStderr | Out-Null
    Write-Host "[domjudge-burst] Stopped and removed $($ids.Count) burst judgehost container(s)."
  } else {
    Write-Host "[domjudge-burst] No burst judgehost containers found."
  }
  if (Stop-TailscaleSidecar) {
    Write-Host "[domjudge-burst] Logged out and removed Tailscale sidecar container."
  }
  if (Stop-SavedTunnel $saved) {
    Write-Host "[domjudge-burst] Closed background SSH tunnel."
  }
  exit 0
}

if ($Action -eq "status") {
  if ($saved.tunnelPid) {
    $proc = Get-Process -Id $saved.tunnelPid -ErrorAction SilentlyContinue
    if ($proc -and $proc.ProcessName -like "ssh*") {
      Write-Host "[domjudge-burst] SSH tunnel: RUNNING (PID $($proc.Id), VPS: $($saved.vps), port $($saved.localPort))"
    } else {
      Write-Host "[domjudge-burst] SSH tunnel: STOPPED"
    }
  }
  $rows = Invoke-Native -FilePath "docker" -Arguments @("ps", "-a", "--filter", "name=^pxl-laptop-", "--format", "table {{.Names}}`t{{.Status}}`t{{.Image}}")
  if ($rows) {
    $rows | Out-Host
  } else {
    Write-Host "[domjudge-burst] No burst containers running."
  }
  exit 0
}

# Default worker count: half of logical CPUs (clamped to 2..6) so the laptop stays responsive.
if ($Workers -le 0) {
  if ($env:WORKERS -match '^[1-9][0-9]*$') {
    $Workers = [int]$env:WORKERS
  } else {
    $cpu = [Environment]::ProcessorCount
    $Workers = [Math]::Min(6, [Math]::Max(2, [int][Math]::Floor($cpu / 2)))
  }
}
if ($Workers -lt 1 -or $Workers -gt 64) {
  Write-Error "Workers must be an integer between 1 and 64 (got $Workers)."
  exit 1
}

$rawHost = if ($env:COMPUTERNAME) { $env:COMPUTERNAME } else { "win" }
$hostTag = ($rawHost.ToLowerInvariant() -replace '[^a-z0-9-]', '')
if ($hostTag.Length -gt 16) { $hostTag = $hostTag.Substring(0, 16) }
$hostTag = $hostTag.Trim('-')
if ([string]::IsNullOrWhiteSpace($hostTag)) { $hostTag = "win" }

$useTailscaleContainer = $false

# Mode 1 (Committee laptops - zero Tailscale install, zero VPS SSH): Docker-only Tailscale sidecar.
if (-not [string]::IsNullOrWhiteSpace($TsAuthKey)) {
  $useTailscaleContainer = $true
  Stop-SavedTunnel $saved | Out-Null
  Stop-TailscaleSidecar | Out-Null

  Write-Host "[domjudge-burst] Pulling $TailscaleImage..."
  Invoke-Native -FilePath "docker" -Arguments @("pull", $TailscaleImage)
  if ($LASTEXITCODE -ne 0) {
    Write-Error "Failed to pull $TailscaleImage."
    exit 1
  }

  Write-Host "[domjudge-burst] Starting ephemeral Tailscale sidecar (laptop-$hostTag)..."
  Invoke-Native -FilePath "docker" -Arguments @(
    "run", "-d",
    "--name", $TsContainerName,
    "--hostname", "laptop-$hostTag",
    "--cap-add", "NET_ADMIN",
    "--cap-add", "NET_RAW",
    "--device", "/dev/net/tun:/dev/net/tun",
    "-e", "TS_USERSPACE=false",
    "-e", "TS_AUTHKEY=$TsAuthKey",
    "-e", "TS_HOSTNAME=laptop-$hostTag",
    "-e", "TS_SOCKET=$TsSocket",
    $TailscaleImage
  ) | Out-Null
  if ($LASTEXITCODE -ne 0) {
    Write-Error "Failed to start $TsContainerName."
    exit 1
  }

  $targetLower = $TsDomserverHost.Trim().ToLowerInvariant()
  $tsTargetIp = ""
  if ($targetLower -match '^\d{1,3}(\.\d{1,3}){3}$') {
    $tsTargetIp = $targetLower
  }

  Write-Host "[domjudge-burst] Waiting for Tailscale to join tailnet and locate '$TsDomserverHost'..."
  $tsConnected = $false
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    Start-Sleep -Seconds 1
    $tsRun = ((Invoke-Native -FilePath "docker" -Arguments @("inspect", "-f", "{{.State.Running}}", $TsContainerName) -QuietStderr) -join "").Trim()
    if ($tsRun -ne "true") {
      Write-Warning "Tailscale sidecar exited unexpectedly. Recent logs:"
      Invoke-Native -FilePath "docker" -Arguments @("logs", "--tail", "25", $TsContainerName)
      Stop-TailscaleSidecar | Out-Null
      exit 1
    }
    $statusJson = ((Invoke-Native -FilePath "docker" -Arguments @("exec", $TsContainerName, "tailscale", "--socket", $TsSocket, "status", "--json") -QuietStderr) -join "`n")
    if (-not $statusJson) { continue }
    try {
      $st = ConvertFrom-Json $statusJson
    } catch {
      continue
    }
    if ($st.BackendState -ne "Running") { continue }
    $tsConnected = $true

    if ($tsTargetIp) { break }
    if ($st.Peer) {
      $onlineMatch = ""
      $fallbackMatch = ""
      foreach ($prop in $st.Peer.PSObject.Properties) {
        $p = $prop.Value
        $hName = if ($p.HostName) { ([string]$p.HostName).ToLowerInvariant() } else { "" }
        $dName = if ($p.DNSName) { ([string]$p.DNSName).ToLowerInvariant() } else { "" }
        if ($hName -eq $targetLower -or $dName.StartsWith("${targetLower}.")) {
          $ipv4 = @($p.TailscaleIPs | Where-Object { ([string]$_) -match '^\d{1,3}(\.\d{1,3}){3}$' }) | Select-Object -First 1
          if ($ipv4) {
            if ($p.Online) { $onlineMatch = [string]$ipv4; break }
            elseif (-not $fallbackMatch) { $fallbackMatch = [string]$ipv4 }
          }
        }
      }
      if ($onlineMatch) { $tsTargetIp = $onlineMatch; break }
      if ($fallbackMatch) { $tsTargetIp = $fallbackMatch; break }
    }
  }

  if (-not $tsConnected) {
    Write-Warning "Tailscale did not finish authenticating within 30s. Recent logs:"
    Invoke-Native -FilePath "docker" -Arguments @("logs", "--tail", "25", $TsContainerName)
    Stop-TailscaleSidecar | Out-Null
    Write-Error "Check that -TsAuthKey is valid, reusable, and not expired."
    exit 1
  }
  if (-not $tsTargetIp) {
    Stop-TailscaleSidecar | Out-Null
    Write-Error "Tailscale connected, but peer '$TsDomserverHost' was not found on your tailnet. Make sure TS_AUTHKEY is set on pxl-domjudge in Coolify and domjudge-tailscale is running."
    exit 1
  }

  Write-Host "[domjudge-burst] Tailscale connected! Verifying DOMserver at http://${tsTargetIp}/api/v4/info..."
  $probeOk = $false
  for ($pTry = 0; $pTry -lt 10; $pTry++) {
    Invoke-Native -FilePath "docker" -Arguments @("exec", $TsContainerName, "wget", "-qO-", "-T", "3", "http://${tsTargetIp}/api/v4/info") -QuietStderr | Out-Null
    if ($LASTEXITCODE -eq 0) {
      $probeOk = $true
      break
    }
    Start-Sleep -Seconds 1
  }
  if (-not $probeOk) {
    Write-Warning "Tailscale status before cleanup:"
    Invoke-Native -FilePath "docker" -Arguments @("exec", $TsContainerName, "tailscale", "--socket", $TsSocket, "status")
    Stop-TailscaleSidecar | Out-Null
    Write-Error "Joined Tailscale, but http://${tsTargetIp}/api/v4/info did not respond. Check that domjudge-tailscale is healthy on the VPS and that your network/firewall is not blocking Tailscale."
    exit 1
  }

  $DomserverUrl = "http://${tsTargetIp}/"
}
# Mode 2 (Lead laptop - automatic SSH discovery + managed tunnel):
elseif ([string]::IsNullOrWhiteSpace($DomserverUrl)) {
  if ([string]::IsNullOrWhiteSpace($Vps) -and $saved.vps) {
    $Vps = $saved.vps
    Write-Host "[domjudge-burst] Using saved VPS: $Vps"
  }
  if ([string]::IsNullOrWhiteSpace($Vps)) {
    $Vps = (Read-Host "Enter your VPS SSH login (e.g. root@123.45.67.89)").Trim()
  }
  if ([string]::IsNullOrWhiteSpace($Vps)) {
    Write-Error "Pass -TsAuthKey <key>, -Vps root@<vps-ip>, or -DomserverUrl <url>."
    exit 1
  }
  if (-not (Get-Command ssh -ErrorAction SilentlyContinue)) {
    Write-Error "OpenSSH client ('ssh') is not installed. Enable 'OpenSSH Client' in Windows Optional Features or use -TsAuthKey."
    exit 1
  }

  $saved.vps = $Vps
  $saved.localPort = $LocalPort
  Write-BurstState $saved

  Write-Host "[domjudge-burst] Connecting to $Vps to locate DOMserver and credentials..."
  $remoteScript = @'
CID=$(docker ps --format '{{.ID}} {{.Image}}' | awk '/domjudge\/domserver/ {print $1; exit}')
if [ -z "$CID" ]; then echo "ERR=NO_DOMSERVER"; exit 0; fi
IP=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' "$CID" | cut -d' ' -f1)
PASS=$(docker exec "$CID" awk '$1 !~ /^#/ && $3 == "judgehost" {print $4; exit}' /opt/domjudge/domserver/etc/restapi.secret 2>/dev/null)
echo "IP=$IP"
echo "PASS=$PASS"
'@ -replace "`r", ""

  $outLines = @(Invoke-Native -FilePath "ssh" -Arguments @("-o", "ConnectTimeout=10", $Vps, "sh", "-s") -StdinText $remoteScript)
  if ($LASTEXITCODE -ne 0) {
    Write-Error "SSH to $Vps failed. Check your VPS address and SSH key."
    exit 1
  }

  $domIp = ""
  $detectedPass = ""
  foreach ($line in $outLines) {
    $t = [string]$line
    if ($t -eq "ERR=NO_DOMSERVER") {
      Write-Error "No running domjudge/domserver container was found on $Vps."
      exit 1
    }
    if ($t.StartsWith("IP=")) { $domIp = $t.Substring(3).Trim() }
    if ($t.StartsWith("PASS=")) { $detectedPass = $t.Substring(5).Trim() }
  }

  if ([string]::IsNullOrWhiteSpace($domIp)) {
    Write-Error "Could not detect DOMserver container IP on $Vps."
    exit 1
  }
  if ([string]::IsNullOrWhiteSpace($JudgedaemonPassword) -and -not [string]::IsNullOrWhiteSpace($detectedPass)) {
    $JudgedaemonPassword = $detectedPass
  }

  Stop-TailscaleSidecar | Out-Null
  Stop-SavedTunnel $saved | Out-Null

  Write-Host "[domjudge-burst] Opening background SSH tunnel (localhost:$LocalPort -> ${domIp}:80)..."
  $sshProc = Start-Process -FilePath "ssh" -ArgumentList @(
    "-N",
    "-o", "ExitOnForwardFailure=yes",
    "-o", "ServerAliveInterval=30",
    "-o", "ServerAliveCountMax=3",
    "-L", "127.0.0.1:${LocalPort}:${domIp}:80",
    $Vps
  ) -WindowStyle Minimized -PassThru

  $saved.tunnelPid = $sshProc.Id
  Write-BurstState $saved

  $ready = $false
  for ($attempt = 0; $attempt -lt 20; $attempt++) {
    Start-Sleep -Milliseconds 500
    if ($sshProc.HasExited) { break }
    try {
      $resp = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:${LocalPort}/api/v4/info" -TimeoutSec 2 -ErrorAction Stop
      if ($resp.StatusCode -eq 200) {
        $ready = $true
        break
      }
    } catch {}
  }

  if (-not $ready) {
    Stop-SavedTunnel $saved | Out-Null
    Write-Error "SSH tunnel to DOMserver did not become ready on localhost:$LocalPort. Check if port $LocalPort is already in use or if SSH asked for a passphrase."
    exit 1
  }

  Write-Host "[domjudge-burst] Tunnel ready!"
  $DomserverUrl = "http://host.docker.internal:${LocalPort}/"
} else {
  if ($DomserverUrl -notmatch '^https?://') {
    Write-Error "DomserverUrl must start with http:// or https:// (got '$DomserverUrl')."
    exit 1
  }
  if (-not $DomserverUrl.EndsWith("/")) {
    $DomserverUrl = "$DomserverUrl/"
  }
}

if ([string]::IsNullOrWhiteSpace($JudgedaemonPassword)) {
  $securePass = Read-Host "DOMJUDGE_JUDGEDAEMON_PASS (from Coolify / restapi.secret)" -AsSecureString
  $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePass)
  try {
    $JudgedaemonPassword = [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  } finally {
    [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  }
}
if ([string]::IsNullOrWhiteSpace($JudgedaemonPassword)) {
  Write-Error "JudgedaemonPassword is required."
  exit 1
}

Write-Host "[domjudge-burst] Pulling $Image..."
Invoke-Native -FilePath "docker" -Arguments @("pull", $Image)
if ($LASTEXITCODE -ne 0) {
  Write-Error "Failed to pull $Image."
  exit 1
}

$startedNames = @()
for ($i = 0; $i -lt $Workers; $i++) {
  $name = "${ContainerPrefix}${i}"
  Invoke-Native -FilePath "docker" -Arguments @("rm", "-f", $name) -QuietStderr | Out-Null

  $runArgs = @(
    "run", "-d",
    "--name", $name,
    "--privileged",
    "--cgroupns=host"
  )
  if ($useTailscaleContainer) {
    $runArgs += @("--network", "container:$TsContainerName")
  } else {
    $runArgs += @("--hostname", "laptop-${hostTag}-${i}")
  }
  $runArgs += @(
    "-v", "/sys/fs/cgroup:/sys/fs/cgroup:rw",
    "-e", "CONTAINER_TIMEZONE=Asia/Amman",
    "-e", "DOMSERVER_BASEURL=$DomserverUrl",
    "-e", "JUDGEDAEMON_USERNAME=judgehost",
    "-e", "JUDGEDAEMON_PASSWORD=$JudgedaemonPassword",
    "-e", "DAEMON_ID=$i",
    $Image
  )

  Invoke-Native -FilePath "docker" -Arguments $runArgs | Out-Null
  if ($LASTEXITCODE -ne 0) {
    Write-Error "Failed to start $name."
    exit 1
  }
  $startedNames += $name
  $label = if ($useTailscaleContainer) { "laptop-${hostTag} (DAEMON_ID=$i)" } else { "laptop-${hostTag}-${i}" }
  Write-Host "[domjudge-burst] Started $name ($label)"
}

Start-Sleep -Seconds 3

$failed = @()
foreach ($name in $startedNames) {
  $running = ((Invoke-Native -FilePath "docker" -Arguments @("inspect", "-f", "{{.State.Running}}", $name) -QuietStderr) -join "").Trim()
  if ($running -ne "true") {
    $failed += $name
  }
}

if ($failed.Count -gt 0) {
  Write-Warning "[domjudge-burst] One or more judgehosts exited right after startup: $($failed -join ', ')"
  Write-Host "--- Recent logs from $($failed[0]) ---"
  Invoke-Native -FilePath "docker" -Arguments @("logs", "--tail", "25", $failed[0])
  Write-Host ""
  Write-Host "Windows / WSL 2 troubleshooting tips:"
  Write-Host "  1. Ensure Docker Desktop uses the WSL 2 engine (Settings -> General -> Use the WSL 2 based engine)."
  Write-Host "  2. If logs mention cgroup memory/swap accounting, add this to %USERPROFILE%\.wslconfig:"
  Write-Host "       [wsl2]"
  Write-Host "       kernelCommandLine=cgroup_enable=memory swapaccount=1"
  Write-Host "     Then run 'wsl --shutdown', reopen Docker Desktop, and re-run this script."
  exit 1
}

$selfCmd = if ($MyInvocation.MyCommand.Path) { "& `"$($MyInvocation.MyCommand.Path)`"" } else { ".\infra\domjudge\burst-laptop.ps1" }
Write-Host ""
Write-Host "[domjudge-burst] Done! $Workers burst judgehost(s) are live - check DOMjudge -> Judgehosts."
Write-Host "  Stop & clean up when done:  $selfCmd -Action stop"
