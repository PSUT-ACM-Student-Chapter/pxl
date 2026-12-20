<#
.SYNOPSIS
  One-command burst DOMjudge judgehost launcher for Windows (Docker Desktop + WSL 2).

.DESCRIPTION
  Connects your Windows laptop to your VPS DOMserver automatically in one command:
    1. Auto-discovers the DOMserver container IP and `judgehost` password over SSH
       (no Coolify lookup, no manual URL, no password copy-paste).
    2. Opens and manages the background SSH tunnel automatically.
    3. Pulls `domjudge/judgehost:9.0.2` and starts N local burst workers.
    4. Remembers your `-Vps` host in %LOCALAPPDATA%\pxl-domjudge-burst.json (never stores passwords),
       so future runs need zero arguments.

  (Advanced: pass `-DomserverUrl` instead of `-Vps` if you already expose DOMserver over Tailscale/WireGuard.)

.EXAMPLE
  # First time (just replace with your VPS SSH login):
  .\infra\domjudge\burst-laptop.ps1 -Vps root@YOUR_VPS_IP
.EXAMPLE
  # Next time (remembers your VPS, auto-picks worker count):
  .\infra\domjudge\burst-laptop.ps1
.EXAMPLE
  # Choose exact number of CPU workers:
  .\infra\domjudge\burst-laptop.ps1 -Workers 4
.EXAMPLE
  # Check status / stop & clean up (also closes the SSH tunnel):
  .\infra\domjudge\burst-laptop.ps1 -Action status
  .\infra\domjudge\burst-laptop.ps1 -Action stop
#>

[CmdletBinding()]
param(
  [ValidateSet("start", "stop", "status")]
  [string]$Action = "start",

  [string]$Vps = $env:DOMJUDGE_VPS,

  [string]$DomserverUrl = $env:DOMSERVER_BASEURL,

  [string]$JudgedaemonPassword = $env:JUDGEDAEMON_PASSWORD,

  [int]$Workers = 0,

  [int]$LocalPort = 18080,

  [string]$Image = "domjudge/judgehost:9.0.2"
)

$ErrorActionPreference = "Stop"
$ContainerPrefix = "pxl-laptop-judgehost-"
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
  $rows = Invoke-Native -FilePath "docker" -Arguments @("ps", "-a", "--filter", "name=^${ContainerPrefix}", "--format", "table {{.Names}}`t{{.Status}}`t{{.Image}}")
  if ($rows) {
    $rows | Out-Host
  } else {
    Write-Host "[domjudge-burst] No burst judgehost containers running."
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

# Mode 1 (default & easiest): Automatic SSH discovery + managed tunnel.
if ([string]::IsNullOrWhiteSpace($DomserverUrl)) {
  if ([string]::IsNullOrWhiteSpace($Vps) -and $saved.vps) {
    $Vps = $saved.vps
    Write-Host "[domjudge-burst] Using saved VPS: $Vps"
  }
  if ([string]::IsNullOrWhiteSpace($Vps)) {
    $Vps = (Read-Host "Enter your VPS SSH login (e.g. root@123.45.67.89)").Trim()
  }
  if ([string]::IsNullOrWhiteSpace($Vps)) {
    Write-Error "A VPS SSH login (e.g. -Vps root@123.45.67.89) or -DomserverUrl is required."
    exit 1
  }
  if (-not (Get-Command ssh -ErrorAction SilentlyContinue)) {
    Write-Error "OpenSSH client ('ssh') is not installed. Enable 'OpenSSH Client' in Windows Optional Features."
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

  # Restart any previous saved SSH tunnel cleanly, then start a fresh managed tunnel.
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

$rawHost = if ($env:COMPUTERNAME) { $env:COMPUTERNAME } else { "win" }
$hostTag = ($rawHost -replace '[^a-zA-Z0-9-]', '')
if ($hostTag.Length -gt 16) { $hostTag = $hostTag.Substring(0, 16) }
if ([string]::IsNullOrWhiteSpace($hostTag)) { $hostTag = "win" }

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

  Invoke-Native -FilePath "docker" -Arguments @(
    "run", "-d",
    "--name", $name,
    "--privileged",
    "--cgroupns=host",
    "--hostname", "laptop-${hostTag}-${i}",
    "-v", "/sys/fs/cgroup:/sys/fs/cgroup:rw",
    "-e", "CONTAINER_TIMEZONE=Asia/Amman",
    "-e", "DOMSERVER_BASEURL=$DomserverUrl",
    "-e", "JUDGEDAEMON_USERNAME=judgehost",
    "-e", "JUDGEDAEMON_PASSWORD=$JudgedaemonPassword",
    "-e", "DAEMON_ID=$i",
    $Image
  ) | Out-Null

  if ($LASTEXITCODE -ne 0) {
    Write-Error "Failed to start $name."
    exit 1
  }
  $startedNames += $name
  Write-Host "[domjudge-burst] Started $name (hostname: laptop-${hostTag}-${i})"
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
Write-Host "[domjudge-burst] Done! $Workers burst judgehost(s) are live — check DOMjudge -> Judgehosts."
Write-Host "  Stop & clean up when done:  $selfCmd -Action stop"
