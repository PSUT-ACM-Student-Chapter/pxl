<#
.SYNOPSIS
  Attach a committee member's Windows laptop (Docker Desktop with WSL 2 backend)
  as a temporary burst DOMjudge judgehost. Requires zero university lab IT permissions.

.DESCRIPTION
  Pulls the pinned `domjudge/judgehost:9.0.2` image and launches one or more
  burst judgehost containers pointing at your WireGuard/Tailscale or IP-allowlisted
  DOMserver URL (do NOT point at a Cloudflare Access / ForwardAuth browser-gated URL).

.EXAMPLE
  .\infra\domjudge\burst-laptop.ps1 -DomserverUrl "http://100.64.0.10:8080/" -Workers 4
.EXAMPLE
  $env:DOMSERVER_BASEURL="http://100.64.0.10:8080/"
  $env:JUDGEDAEMON_PASSWORD="..."
  .\infra\domjudge\burst-laptop.ps1 -Workers 2
.EXAMPLE
  .\infra\domjudge\burst-laptop.ps1 -Action status
.EXAMPLE
  .\infra\domjudge\burst-laptop.ps1 -Action stop
#>

[CmdletBinding()]
param(
  [ValidateSet("start", "stop", "status")]
  [string]$Action = "start",

  [string]$DomserverUrl = $env:DOMSERVER_BASEURL,

  [string]$JudgedaemonPassword = $env:JUDGEDAEMON_PASSWORD,

  [int]$Workers = $(if ($env:WORKERS -match '^[1-9][0-9]*$') { [int]$env:WORKERS } else { 2 }),

  [string]$Image = "domjudge/judgehost:9.0.2"
)

$ErrorActionPreference = "Stop"
$ContainerPrefix = "pxl-laptop-judgehost-"

# Windows PowerShell 5.1 treats native stderr output as a terminating error when
# $ErrorActionPreference = "Stop". Always run docker via this helper and inspect $LASTEXITCODE.
function Invoke-Docker {
  param(
    [Parameter(Mandatory = $true)]
    [string[]]$Arguments,
    [switch]$QuietStderr
  )
  $prev = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    if ($QuietStderr) {
      & docker @Arguments 2>$null
    } else {
      & docker @Arguments
    }
  } finally {
    $ErrorActionPreference = $prev
  }
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Write-Error "Docker Desktop is required. Install Docker Desktop for Windows with the WSL 2 backend enabled."
  exit 1
}

$osType = ((Invoke-Docker -Arguments @("info", "--format", "{{.OSType}}") -QuietStderr) -join "").Trim()
if ($LASTEXITCODE -ne 0 -or -not $osType) {
  Write-Error "Docker daemon is not running. Start Docker Desktop first and wait until it shows Running."
  exit 1
}
if ($osType -ne "linux") {
  Write-Error "Docker Desktop is currently in '$osType' container mode. Switch Docker Desktop to Linux containers (WSL 2 backend) and retry."
  exit 1
}

if ($Action -eq "stop") {
  $ids = @(
    Invoke-Docker -Arguments @("ps", "-aq", "--filter", "name=^${ContainerPrefix}") -QuietStderr |
      Where-Object { $_ -and $_.Trim() -ne "" }
  )
  if ($ids.Count -eq 0) {
    Write-Host "[domjudge-burst] No burst judgehost containers found."
    exit 0
  }
  Invoke-Docker -Arguments (@("rm", "-f") + $ids) -QuietStderr | Out-Null
  Write-Host "[domjudge-burst] Stopped and removed $($ids.Count) burst judgehost container(s)."
  exit 0
}

if ($Action -eq "status") {
  $rows = Invoke-Docker -Arguments @("ps", "-a", "--filter", "name=^${ContainerPrefix}", "--format", "table {{.Names}}`t{{.Status}}`t{{.Image}}")
  if ($rows) {
    $rows | Out-Host
  } else {
    Write-Host "[domjudge-burst] No burst judgehost containers running."
  }
  exit 0
}

if ($Workers -lt 1 -or $Workers -gt 64) {
  Write-Error "Workers must be an integer between 1 and 64 (got $Workers)."
  exit 1
}

if ([string]::IsNullOrWhiteSpace($DomserverUrl)) {
  $DomserverUrl = (Read-Host "DOMserver Base URL (WireGuard/Tailscale/IP-allowlisted, e.g. http://100.x.y.z:8080/)").Trim()
}
if ([string]::IsNullOrWhiteSpace($DomserverUrl)) {
  Write-Error "DomserverUrl is required."
  exit 1
}
if ($DomserverUrl -notmatch '^https?://') {
  Write-Error "DomserverUrl must start with http:// or https:// (got '$DomserverUrl')."
  exit 1
}
if (-not $DomserverUrl.EndsWith("/")) {
  $DomserverUrl = "$DomserverUrl/"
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
Invoke-Docker -Arguments @("pull", $Image)
if ($LASTEXITCODE -ne 0) {
  Write-Error "Failed to pull $Image."
  exit 1
}

$startedNames = @()
for ($i = 0; $i -lt $Workers; $i++) {
  $name = "${ContainerPrefix}${i}"
  Invoke-Docker -Arguments @("rm", "-f", $name) -QuietStderr | Out-Null

  Invoke-Docker -Arguments @(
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
  $running = ((Invoke-Docker -Arguments @("inspect", "-f", "{{.State.Running}}", $name) -QuietStderr) -join "").Trim()
  if ($running -ne "true") {
    $failed += $name
  }
}

if ($failed.Count -gt 0) {
  Write-Warning "[domjudge-burst] One or more judgehosts exited right after startup: $($failed -join ', ')"
  Write-Host "--- Recent logs from $($failed[0]) ---"
  Invoke-Docker -Arguments @("logs", "--tail", "25", $failed[0])
  Write-Host ""
  Write-Host "Windows / WSL 2 troubleshooting tips:"
  Write-Host "  1. Ensure Docker Desktop uses the WSL 2 engine (Settings -> General -> Use the WSL 2 based engine)."
  Write-Host "  2. If logs mention cgroup memory/swap accounting, add this to %USERPROFILE%\.wslconfig:"
  Write-Host "       [wsl2]"
  Write-Host "       kernelCommandLine=cgroup_enable=memory swapaccount=1"
  Write-Host "     Then run 'wsl --shutdown', reopen Docker Desktop, and re-run this script."
  Write-Host "  3. Ensure DomserverUrl is directly reachable (WireGuard/Tailscale/IP-allowlisted), not behind Cloudflare Access."
  exit 1
}

Write-Host ""
Write-Host "[domjudge-burst] All $Workers burst judgehost(s) are running! Check DOMjudge -> Judgehosts."
Write-Host "  Check status:   .\infra\domjudge\burst-laptop.ps1 -Action status"
Write-Host "  View logs:      docker logs -f ${ContainerPrefix}0"
Write-Host "  Stop & cleanup: .\infra\domjudge\burst-laptop.ps1 -Action stop"
