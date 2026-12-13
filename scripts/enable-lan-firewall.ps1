# Run this script in an elevated PowerShell window.
# It permits Your PC only from the local subnet on a Private network profile.
# It does not open router ports or permit Internet-wide access.
$ErrorActionPreference = 'Stop'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Administrator rights are required. Reopen PowerShell with Run as administrator.'
}
$profiles = Get-NetConnectionProfile
$active = @($profiles | Where-Object { $_.IPv4Connectivity -ne 'Disconnected' })
if (-not $active -or @($active | Where-Object { $_.NetworkCategory -eq 'Private' }).Count -eq 0) {
    throw 'No active Private network profile was found. Set your trusted home Wi-Fi/Ethernet profile to Private in Windows Settings, then rerun. This script will not change the network profile.'
}
$tcpName = 'YourPC-LAN-TCP'
$udpName = 'YourPC-LAN-Discovery-UDP'
$tcpRule = Get-NetFirewallRule -Name $tcpName -ErrorAction SilentlyContinue
if (-not $tcpRule) {
    New-NetFirewallRule -Name $tcpName -DisplayName 'Your PC - Local Network TCP' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 3300,3301,4000,4443 -RemoteAddress LocalSubnet -Profile Private -Enabled True | Out-Null
} else {
    $tcpRule | Get-NetFirewallPortFilter | Set-NetFirewallPortFilter -LocalPort 3300,3301,4000,4443
}
if (-not (Get-NetFirewallRule -Name $udpName -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -Name $udpName -DisplayName 'Your PC - Local Network Discovery UDP' -Direction Inbound -Action Allow -Protocol UDP -LocalPort 4011 -RemoteAddress LocalSubnet -Profile Private -Enabled True | Out-Null
}
Get-NetFirewallRule -Name $tcpName,$udpName | Select-Object DisplayName,Enabled,Profile,Direction,Action | Format-Table -AutoSize
Write-Host 'Your PC firewall access is limited to devices on the local subnet and Private network profile.' -ForegroundColor Green
