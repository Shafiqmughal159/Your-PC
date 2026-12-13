# Your PC Windows Agent startup recovery
# Serialized startup prevents duplicate agent processes during simultaneous logon tasks.
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$AgentDir = Join-Path $Root 'apps\windows-agent'
$Entry = Join-Path $AgentDir 'src\index.js'
$LogDir = Join-Path $Root 'logs'
New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
$StdOut = Join-Path $LogDir 'windows-agent-startup.stdout.log'
$StdErr = Join-Path $LogDir 'windows-agent-startup.stderr.log'
$LockPath = Join-Path $LogDir 'windows-agent-startup.lock'
$HealthUrl = 'http://127.0.0.1:4000/api/health'
$Lock = $null

function Write-StartupLog([string]$Path, [string]$Message) {
  $line = "[$(Get-Date -Format o)] $Message"
  for ($attempt = 0; $attempt -lt 5; $attempt++) {
    try { Add-Content -LiteralPath $Path -Value $line -ErrorAction Stop; return }
    catch { Start-Sleep -Milliseconds 300 }
  }
}

function Get-AgentProcess {
  Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
    Where-Object {
      $_.CommandLine -and (
        $_.CommandLine.Contains($Entry) -or
        $_.CommandLine -match '--env-file=\.\.\/\.\.\/\.env\s+"?src/index\.js"?'
      )
    } |
    Select-Object -First 1
}

try {
  if (-not (Test-Path -LiteralPath $Entry)) { throw "Agent entry point missing: $Entry" }
  if (-not (Test-Path -LiteralPath (Join-Path $Root '.env'))) { throw 'Your PC .env file is missing.' }
  $Node = (Get-Command node -ErrorAction Stop).Source

  # Serialize all logon/startup invocations. A second invocation waits for this lock.
  $lockDeadline = (Get-Date).AddSeconds(30)
  do {
    try {
      $Lock = [System.IO.File]::Open($LockPath, [System.IO.FileMode]::OpenOrCreate, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
      break
    } catch {
      Start-Sleep -Milliseconds 500
    }
  } while ((Get-Date) -lt $lockDeadline)
  if (-not $Lock) { throw 'Could not acquire the startup lock within 30 seconds.' }

  $existing = Get-AgentProcess
  if ($existing) {
    Write-StartupLog $StdOut "Agent already running (PID $($existing.ProcessId)); no duplicate started."
    exit 0
  }

  # Allow slow Windows/network startup; retry health until the backend reports UP.
  $deadline = (Get-Date).AddMinutes(5)
  $healthy = $false
  do {
    try {
      $health = Invoke-RestMethod -Uri $HealthUrl -TimeoutSec 4
      if ($health.status -eq 'UP') { $healthy = $true; break }
    } catch {}
    Start-Sleep -Seconds 3
  } while ((Get-Date) -lt $deadline)

  if (-not $healthy) { throw 'Backend did not report UP within 5 minutes; agent was not launched.' }

  # Recheck under the lock immediately before launch.
  $existing = Get-AgentProcess
  if ($existing) {
    Write-StartupLog $StdOut "Agent became active during startup wait (PID $($existing.ProcessId)); no duplicate started."
    exit 0
  }

  $process = Start-Process -FilePath $Node -ArgumentList '--env-file=../../.env "src/index.js"' -WorkingDirectory $AgentDir -WindowStyle Hidden -RedirectStandardOutput (Join-Path $Root 'logs\windows-agent.stdout.log') -RedirectStandardError (Join-Path $Root 'logs\windows-agent.stderr.log') -PassThru

  # Confirm the child process appears before releasing the startup lock.
  $confirmDeadline = (Get-Date).AddSeconds(10)
  $started = $null
  do {
    Start-Sleep -Milliseconds 500
    $started = Get-AgentProcess
  } while (-not $started -and (Get-Date) -lt $confirmDeadline)

  if (-not $started) { throw "Agent process did not remain running after launch (launcher PID $($process.Id))." }
  Write-StartupLog $StdOut "Agent launched and process verified (PID $($started.ProcessId))."
  exit 0
} catch {
  Write-StartupLog $StdErr "Startup failure: $($_.Exception.Message)"
  exit 1
} finally {
  if ($Lock) { $Lock.Dispose() }
}
