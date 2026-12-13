<#
.SYNOPSIS
  Safely starts Your PC services without terminating unrelated applications.
#>
param([switch]$NoAgent,[switch]$RestartAgent)
$ErrorActionPreference = 'Stop'
$SourceDir = Split-Path $PSScriptRoot -Parent
Set-Location $SourceDir
$Node = (Get-Command node -ErrorAction Stop).Source
$failed = $false
$webPort = 3300
$webHttpsPort = 3301
$webHttpsPortLine = Get-Content (Join-Path $SourceDir '.env') | Where-Object { $_ -match '^WEB_HTTPS_PORT=\d+$' } | Select-Object -First 1
if ($webHttpsPortLine -match '^WEB_HTTPS_PORT=(\d+)$') { $webHttpsPort = [int]$Matches[1] }
$webPortLine = Get-Content (Join-Path $SourceDir '.env') | Where-Object { $_ -match '^WEB_PORT=\d+$' } | Select-Object -First 1
if ($webPortLine -match '^WEB_PORT=(\d+)$') { $webPort = [int]$Matches[1] }

function Write-Info([string]$m) { Write-Host "[Your PC] $m" -ForegroundColor Cyan }
function Write-Ok([string]$m) { Write-Host "[Your PC] OK: $m" -ForegroundColor Green }
function Write-Warn([string]$m) { Write-Host "[Your PC] WARN: $m" -ForegroundColor Yellow }
function Write-Err([string]$m) { Write-Host "[Your PC] ERROR: $m" -ForegroundColor Red; $script:failed = $true }
function Get-Listener([int]$Port) {
  return @(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
}
function Test-Http([string]$Uri) {
  try {
    $r = Invoke-WebRequest -Uri $Uri -Method Get -TimeoutSec 3 -UseBasicParsing
    return ($r.StatusCode -ge 200 -and $r.StatusCode -lt 400)
  } catch { return $false }
}
function Start-NodeComponent([string]$Name,[string]$WorkingDirectory,[switch]$Visible,[switch]$Agent) {
  $entry = Join-Path $WorkingDirectory 'src\index.js'
  $existing = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains($entry) }
  if ($existing) { Write-Info "$Name already running (PID $($existing[0].ProcessId)); not starting a duplicate."; return }
  $args = '--env-file=../../.env "' + $entry + '"'
  if ($Agent) { $args += ' --yourpc-agent' }
  $windowStyle = if ($Visible) { 'Normal' } else { 'Hidden' }
  Start-Process -FilePath $Node -ArgumentList $args -WorkingDirectory $WorkingDirectory -WindowStyle $windowStyle
  Write-Info "$Name start requested."
}

Write-Info "Using Your PC HTTP port $webPort and HTTPS port $webHttpsPort. Port 3000 is left untouched."
$serverHealthy = Test-Http 'http://127.0.0.1:4000/api/health'
if ($serverHealthy) {
  Write-Ok 'Backend already healthy on port 4000.'
} else {
  $serverListeners = Get-Listener 4000
  $tlsListeners = Get-Listener 4443
  if ($serverListeners.Count -gt 0) {
    Write-Err "Port 4000 is occupied by PID(s) $($serverListeners -join ', ') but is not Your PC. Nothing was terminated."
  } elseif ($tlsListeners.Count -gt 0) {
    Write-Err "Port 4443 is occupied by PID(s) $($tlsListeners -join ', '); HTTPS relay cannot start. Nothing was terminated."
  } else {
    Start-NodeComponent 'Backend' (Join-Path $SourceDir 'apps\server')
    $until = (Get-Date).AddSeconds(20)
    while ((Get-Date) -lt $until -and -not (Test-Http 'http://127.0.0.1:4000/api/health')) { Start-Sleep -Milliseconds 500 }
    $serverHealthy = Test-Http 'http://127.0.0.1:4000/api/health'
    if ($serverHealthy) { Write-Ok 'Backend API healthy.' } else { Write-Err 'Backend did not become healthy within 20 seconds.' }
  }
}

$webUrl = "http://127.0.0.1:$webPort/"
if (Test-Http $webUrl) {
  Write-Ok "Web dashboard responds on port $webPort."
} else {
  $webListeners = Get-Listener $webPort
  if ($webListeners.Count -gt 0) {
    Write-Err "Port $webPort is occupied by PID(s) $($webListeners -join ', ') and is not a verified Your PC dashboard. Nothing was terminated."
  } else {
    $webDir = Join-Path $SourceDir 'apps\web'
    $webEntry = Join-Path $webDir 'server.js'
    $webExisting = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
      Where-Object { $_.CommandLine -and $_.CommandLine.Contains($webEntry) }
    if (-not $webExisting) {
      $webArgs = '--env-file=../../.env "' + $webEntry + '"'
      Start-Process -FilePath $Node -ArgumentList $webArgs -WorkingDirectory $webDir -WindowStyle Hidden
      Write-Info 'Web dashboard start requested.'
    }
    $until = (Get-Date).AddSeconds(15)
    while ((Get-Date) -lt $until -and -not (Test-Http $webUrl)) { Start-Sleep -Milliseconds 500 }
    if (Test-Http $webUrl) { Write-Ok "Web dashboard responds on port $webPort." }
    else { Write-Err "Web dashboard did not become healthy on port $webPort within 15 seconds." }
  }
}

# Verify the TLS dashboard required by the Android client.
$secureWebListeners = Get-Listener $webHttpsPort
$webEntry = Join-Path (Join-Path $SourceDir 'apps\web') 'server.js'
$secureWebOwner = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -and $_.CommandLine.Contains($webEntry) }
if ($secureWebListeners.Count -eq 0) {
  Write-Err "HTTPS dashboard is not listening on port $webHttpsPort. Restart the Your PC web service after updating it."
} elseif ($secureWebOwner) {
  Write-Ok "HTTPS dashboard listener detected on port $webHttpsPort."
} else {
  Write-Err "Port $webHttpsPort is occupied by an unverified process. Nothing was terminated."
}
if (-not $NoAgent) {
  $agentDir = Join-Path $SourceDir 'apps\windows-agent'
  $agentEntry = Join-Path $agentDir 'src\index.js'
  $allNode = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue
  $agent = $allNode | Where-Object { $_.CommandLine -and ($_.CommandLine.Contains($agentEntry) -or $_.CommandLine.Contains('--yourpc-agent')) }
  $legacyAgent = $allNode | Where-Object { $_.CommandLine -and $_.CommandLine -match '--env-file=\.\.\/\.\.\/\.env\s+"?src/index\.js"?' }
  if ($agent -and $RestartAgent) {
    foreach ($runningAgent in $agent) {
      Stop-Process -Id $runningAgent.ProcessId -Force
      Write-Warn "Restarted only the uniquely identified Your PC agent process (PID $($runningAgent.ProcessId))."
    }
    Start-Sleep -Milliseconds 700
    $agent = @()
  }
  if ($agent) {
    Write-Warn "Windows agent is already running (PID $($agent[0].ProcessId)); no duplicate was started. If its pairing code is hidden, rerun with -RestartAgent."
  } elseif ($legacyAgent) {
    Write-Warn 'A legacy Node process uses ambiguous startup arguments. No process was stopped and no second agent was started; restart Windows, then run start-all.ps1 to open the pairing console.'
  } elseif ($serverHealthy) {
    Start-NodeComponent 'Windows agent' $agentDir -Visible -Agent
    Write-Info 'A visible Windows Agent console is opening. Enter the displayed eight-character code in Your PC on your phone.'
  } else {
    Write-Warn 'Agent not started because the backend is not healthy.'
  }
}

if ($failed) {
  Write-Err 'Startup completed with unresolved errors. Review the messages above.'
  exit 1
}
Write-Ok 'Startup checks completed. Device pairing and Android operation require separate verification.'
