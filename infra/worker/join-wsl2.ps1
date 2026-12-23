<#
.SYNOPSIS
  Zero-Docker Windows bootstrapper for pxl-worker using WSL2 (real Linux kernel + ioi/isolate).
.EXAMPLE
  ./infra/worker/join-wsl2.ps1 -Arenas 'https://arena.psutacm.com' -Token 'pxl_wrk_...' -Name 'Lab301-Win01' -Pool 'official' -Slots 4
#>
param(
  [Parameter(Mandatory = $true)][string]$Arenas,
  [Parameter(Mandatory = $true)][string]$Token,
  [string]$Name = $env:COMPUTERNAME,
  [ValidateSet('reference', 'official', 'ide')][string]$Pool = 'official',
  [ValidateRange(1, 32)][int]$Slots = 2,
  [string]$Distro = 'Ubuntu'
)

$ErrorActionPreference = 'Stop'

if (-not (Get-Command wsl.exe -ErrorAction SilentlyContinue)) {
  Write-Error "WSL2 is not installed. Run 'wsl --install -d Ubuntu' from an Administrator PowerShell first."
  exit 1
}

$repoRootWin = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$repoRootWsl = (wsl.exe -d $Distro -- wslpath -a $repoRootWin).Trim()

Write-Host "Starting pxl-worker inside WSL2 ($Distro) -> $Arenas (pool=$Pool, slots=$Slots)..." -ForegroundColor Cyan

# Pass token & parameters via environment variables / positional args (zero shell string interpolation).
$env:PXL_ARENAS = $Arenas
$env:PXL_WORKER_TOKEN = $Token
$env:WSLENV = "PXL_ARENAS/u:PXL_WORKER_TOKEN/u"

$script = @'
set -euo pipefail
repo_root="$1"
worker_name="$2"
worker_pool="$3"
worker_slots="$4"
bin="$(command -v pxl-worker || true)"
if [ -z "$bin" ]; then
  mkdir -p "$HOME/.local/bin"
  (cd "$repo_root/apps/worker" && go build -o "$HOME/.local/bin/pxl-worker" ./cmd/pxl-worker)
  bin="$HOME/.local/bin/pxl-worker"
fi
exec "$bin" join --name "$worker_name" --pool "$worker_pool" --slots "$worker_slots"
'@

wsl.exe -d $Distro -- bash -lc $script _ $repoRootWsl $Name $Pool "$Slots"
