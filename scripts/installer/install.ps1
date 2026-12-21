<#
.SYNOPSIS
    Professional Windows Installer & Uninstaller for Your PC Agent
    MIT License - Your PC Open-Source Project
#>

param(
    [Parameter(Mandatory=$false)]
    [ValidateSet('install', 'uninstall', 'status')]
    [string]$Action = 'install',

    [Parameter(Mandatory=$false)]
    [string]$InstallDir = "$env:ProgramFiles\Your PC",

    [Parameter(Mandatory=$false)]
    [string]$RelayUrl = "wss://127.0.0.1:4443",

    [Parameter(Mandatory=$false)]
    [string]$BootstrapSecret = ""
)

$ErrorActionPreference = 'Stop'

function Write-Step([string]$msg) {
    Write-Host "[Your PC Installer] $msg" -ForegroundColor Cyan
}

function Write-Success([string]$msg) {
    Write-Host "[Your PC Installer] OK: $msg" -ForegroundColor Green
}

function Write-Err([string]$msg) {
    Write-Host "[Your PC Installer] ERROR: $msg" -ForegroundColor Red
}

function Generate-SecureToken([int]$bytes = 32) {
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $buf = New-Object byte[] $bytes
    $rng.GetBytes($buf)
    $hex = -join ($buf | ForEach-Object { "{0:x2}" -f $_ })
    return $hex
}

if ($Action -eq 'install') {
    Write-Step "Preparing Your PC Windows Agent installation..."

    # Check Administrative privilege
    $isAdmin = $false
    try {
        $user = [Security.Principal.WindowsIdentity]::GetCurrent()
        $principal = New-Object Security.Principal.WindowsPrincipal($user)
        $isAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    } catch {
        $isAdmin = $false
    }
    if (-not $isAdmin -and [string]::IsNullOrWhiteSpace($PSBoundParameters['InstallDir'])) {
        $InstallDir = "$env:LOCALAPPDATA\Programs\Your PC"
        Write-Step "Defaulting to per-user directory: $InstallDir"
    }

    New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
    New-Item -ItemType Directory -Path "$InstallDir\bin" -Force | Out-Null
    New-Item -ItemType Directory -Path "$InstallDir\config" -Force | Out-Null
    New-Item -ItemType Directory -Path "$InstallDir\logs" -Force | Out-Null

    Write-Step "Packaging runtime payload..."
    $SourceDir = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent

    # Copy essential binaries and agent sources
    Copy-Item -Path "$SourceDir\apps\windows-agent\*" -Destination "$InstallDir\bin\" -Recurse -Force
    Copy-Item -Path "$SourceDir\packages" -Destination "$InstallDir\" -Recurse -Force
    Copy-Item -Path "$SourceDir\node_modules" -Destination "$InstallDir\" -Recurse -Force -ErrorAction SilentlyContinue

    # Use the same bootstrap secret configured on the server; never generate an agent-only secret.
    if ([string]::IsNullOrWhiteSpace($BootstrapSecret)) {
        $serverEnvPath = Join-Path $SourceDir '.env'
        if (Test-Path $serverEnvPath) {
            $secretLine = Get-Content $serverEnvPath | Where-Object { $_ -match '^AGENT_BOOTSTRAP_SECRET=' } | Select-Object -First 1
            if ($secretLine -match '^AGENT_BOOTSTRAP_SECRET=(.+)$') { $BootstrapSecret = $Matches[1].Trim() }
        }
    }
    if ([string]::IsNullOrWhiteSpace($BootstrapSecret) -or $BootstrapSecret.Length -lt 32) {
        throw 'Server AGENT_BOOTSTRAP_SECRET is not configured. Set a strong shared secret in the server .env or pass -BootstrapSecret from a secure channel.'
    }
    $bootstrapSecret = $BootstrapSecret

    # Trust the local server certificate explicitly for the agent WSS connection.
    # This preserves TLS verification; it does not disable certificate validation.
    $sourceServerCertPath = Join-Path $SourceDir 'apps\server\certs\tls.crt'
    $serverCertPath = Join-Path $InstallDir 'config\server-tls.crt'
    if ($RelayUrl -match '^wss://(localhost|127\.0\.0\.1)(:|$)') {
        if (-not (Test-Path -LiteralPath $sourceServerCertPath -PathType Leaf)) {
            throw 'The local server TLS certificate is missing. Start Your PC server once, then run the agent installer again.'
        }
        Copy-Item -LiteralPath $sourceServerCertPath -Destination $serverCertPath -Force
    }

    # Generate configuration with strict Windows ACLs
    $configContent = @"
# Your PC Agent Configuration
RELAY_URL=$RelayUrl
YOURPC_DEVICE_NAME=$env:COMPUTERNAME
AGENT_BOOTSTRAP_SECRET=$bootstrapSecret
YOURPC_STORAGE_ROOT=$env:USERPROFILE\.yourpc\workspaces
NODE_ENV=production
"@
    if (Test-Path -LiteralPath $serverCertPath -PathType Leaf) {
        $configContent += "`r`nNODE_EXTRA_CA_CERTS=`"$serverCertPath`""
    }
    $agentEnvPath = "$InstallDir\config\agent.env"
    Set-Content -Path $agentEnvPath -Value $configContent -Encoding utf8

    # Apply secure Windows ACL: only current user and Administrators can read this file
    try {
        $acl = Get-Acl $agentEnvPath
        $acl.SetAccessRuleProtection($true, $false)
        $currentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
        $userRule = New-Object System.Security.AccessControl.FileSystemAccessRule($currentUser, "FullControl", "Allow")
        $acl.AddAccessRule($userRule)
        if ($isAdmin) {
            $adminRule = New-Object System.Security.AccessControl.FileSystemAccessRule("BUILTIN\Administrators", "FullControl", "Allow")
            $acl.AddAccessRule($adminRule)
        }
        Set-Acl $agentEnvPath $acl
        Write-Success "Applied restricted Windows ACLs to agent configuration."
    } catch {
        throw "Could not secure the Your PC agent configuration file ACL. Installation stopped to protect the bootstrap credential. $($_.Exception.Message)"
    }

    # Configure Windows Firewall for Private Network Profile only
    if ($isAdmin) {
        Write-Step "Configuring Windows Firewall rules for Private Network profile..."
        try {
            # Replace prior rules with the least-privilege encrypted LAN rules.
            netsh advfirewall firewall delete rule name="Your PC - Web Dashboard" | Out-Null
            netsh advfirewall firewall delete rule name="Your PC - API Relay" | Out-Null
            netsh advfirewall firewall delete rule name="Your PC - Local Discovery" | Out-Null
            netsh advfirewall firewall add rule name="Your PC - Web Dashboard" dir=in action=allow protocol=TCP localport=3301 profile=private | Out-Null
            netsh advfirewall firewall add rule name="Your PC - API Relay" dir=in action=allow protocol=TCP localport=4443 profile=private | Out-Null
            netsh advfirewall firewall add rule name="Your PC - Local Discovery" dir=in action=allow protocol=UDP localport=4011 profile=private | Out-Null
            Write-Success "Windows Firewall configured for Private network profile (TCP 3301, 4443; UDP 4011)."
        } catch {
            Write-Step "Note: Firewall rules could not be set automatically: $($_.Exception.Message)"
        }
    } else {
        Write-Step "Run as Administrator to open only encrypted ports 3301, 4443 (TCP) and local discovery 4011 (UDP) on Private networks."
    }

    # Generate Windows startup script
    $runnerScript = @"
@echo off
title Your PC Agent Host
cd /d "$InstallDir\bin"
node --env-file="$InstallDir\config\agent.env" src/index.js
"@
    Set-Content -Path "$InstallDir\start-agent.bat" -Value $runnerScript -Encoding ascii

    # Create uninstaller
    $uninstallScript = @"
@echo off
title Uninstall Your PC Agent
echo Stopping any running Your PC agents...
taskkill /f /fi "WINDOWTITLE eq Your PC Agent Host" 2>nul
echo Removing firewall rules if present...
netsh advfirewall firewall delete rule name="Your PC - Web Dashboard" 2>nul
netsh advfirewall firewall delete rule name="Your PC - API Relay" 2>nul
netsh advfirewall firewall delete rule name="Your PC - Local Discovery" 2>nul
echo Removing files...
rd /s /q "$InstallDir"
echo Your PC Agent uninstalled successfully.
pause
"@
    Set-Content -Path "$InstallDir\uninstall.bat" -Value $uninstallScript -Encoding ascii

    Write-Success "Your PC Windows Agent installed successfully at: $InstallDir"
    Write-Host "To launch agent: run '$InstallDir\start-agent.bat'" -ForegroundColor Yellow
}
elseif ($Action -eq 'uninstall') {
    Write-Step "Uninstalling Your PC Agent from $InstallDir..."
    if (Test-Path $InstallDir) {
        Remove-Item -Path $InstallDir -Recurse -Force
        Write-Success "Your PC Agent has been uninstalled."
    } else {
        Write-Host "Installation directory does not exist: $InstallDir" -ForegroundColor Yellow
    }
}
elseif ($Action -eq 'status') {
    if (Test-Path "$InstallDir\start-agent.bat") {
        Write-Success "Your PC Agent is INSTALLED at $InstallDir"
    } else {
        Write-Host "Your PC Agent is NOT INSTALLED at $InstallDir" -ForegroundColor Red
    }
}
