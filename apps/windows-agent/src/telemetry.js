import os from 'node:os';
import { exec, execFile } from 'node:child_process';
import util from 'node:util';

const execAsync = util.promisify(exec);
const execFileAsync = util.promisify(execFile);

let lastCpuInfo = null;
let cachedHardwareSnapshot = null;
let cachedHardwareAt = 0;
const HARDWARE_CACHE_TTL_MS = 15000;

function getCpuTimes() {
  const cpus = os.cpus();
  let user = 0;
  let nice = 0;
  let sys = 0;
  let idle = 0;
  let irq = 0;
  for (const cpu of cpus) {
    user += cpu.times.user;
    nice += cpu.times.nice || 0;
    sys += cpu.times.sys;
    idle += cpu.times.idle;
    irq += cpu.times.irq || 0;
  }
  const total = user + nice + sys + idle + irq;
  return { total, idle };
}

/**
 * Collect real Windows system telemetry (CPU, RAM, Disks, Battery, Network, OS info)
 */
export async function getSystemTelemetry() {
  // 1. CPU calculation (on first sample, take a brief 120ms delta for an immediate real reading)
  if (!lastCpuInfo) {
    lastCpuInfo = getCpuTimes();
    await new Promise(resolve => setTimeout(resolve, 120));
  }
  const currentCpu = getCpuTimes();
  let cpuUsagePercent = 0;
  const idleDiff = currentCpu.idle - lastCpuInfo.idle;
  const totalDiff = currentCpu.total - lastCpuInfo.total;
  if (totalDiff > 0) {
    cpuUsagePercent = Math.max(0, Math.min(100, Math.round((1 - idleDiff / totalDiff) * 100)));
  }
  lastCpuInfo = currentCpu;

  // 2. RAM metrics
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;
  const ramUsagePercent = Math.round((usedMem / totalMem) * 100);

  // 3. Network Interfaces
  const netInterfaces = os.networkInterfaces();
  const activeIps = [];
  for (const [name, addrs] of Object.entries(netInterfaces)) {
    for (const addr of addrs) {
      if (!addr.internal && addr.family === 'IPv4') {
        activeIps.push({ interface: name, address: addr.address });
      }
    }
  }

  // 4. Windows Disks & Battery (cached for 15s to avoid spawning PowerShell on every telemetry tick)
  let disks = cachedHardwareSnapshot?.disks || [];
  let battery = cachedHardwareSnapshot?.battery || { hasBattery: false, percentage: 100, charging: false };

  if (!cachedHardwareSnapshot || Date.now() - cachedHardwareAt > HARDWARE_CACHE_TTL_MS) {
    try {
      const psScript = `
        $disks = @(Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" -ErrorAction SilentlyContinue | Select-Object DeviceID, Size, FreeSpace);
        $battery = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object EstimatedChargeRemaining, BatteryStatus;
        [PSCustomObject]@{
          disks = $disks;
          battery = $battery;
        } | ConvertTo-Json -Compress -Depth 3
      `;
      const { stdout } = await execFileAsync('powershell.exe', [
        '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', psScript
      ], { windowsHide: true, timeout: 8000, encoding: 'utf8' });

      if (stdout.trim()) {
        const parsed = JSON.parse(stdout.trim());
        if (parsed.disks) {
          const list = Array.isArray(parsed.disks) ? parsed.disks : [parsed.disks];
          disks = list.filter(d => d && d.DeviceID).map(d => ({
            drive: d.DeviceID,
            totalGB: Math.round((d.Size || 0) / (1024 * 1024 * 1024)),
            freeGB: Math.round((d.FreeSpace || 0) / (1024 * 1024 * 1024)),
            usedPercent: d.Size ? Math.round(((d.Size - d.FreeSpace) / d.Size) * 100) : 0
          }));
        }
        if (parsed.battery && parsed.battery.EstimatedChargeRemaining !== undefined) {
          battery = {
            hasBattery: true,
            percentage: parsed.battery.EstimatedChargeRemaining || 0,
            charging: parsed.battery.BatteryStatus === 2 || parsed.battery.BatteryStatus === 6
          };
        } else {
          battery = {
            hasBattery: false,
            percentage: 100,
            charging: false
          };
        }
        cachedHardwareSnapshot = { disks, battery };
        cachedHardwareAt = Date.now();
      }
    } catch {
      if (!cachedHardwareSnapshot) {
        disks = [{ drive: 'C:', totalGB: 0, freeGB: 0, usedPercent: 0 }];
      }
    }
  }

  return {
    os: {
      platform: 'Windows',
      release: os.release(),
      hostname: os.hostname(),
      uptimeSeconds: os.uptime(),
      arch: os.arch()
    },
    cpu: {
      model: os.cpus()[0]?.model || 'Windows Processor',
      cores: os.cpus().length,
      usagePercent: cpuUsagePercent
    },
    memory: {
      totalBytes: totalMem,
      usedBytes: usedMem,
      freeBytes: freeMem,
      usagePercent: ramUsagePercent
    },
    disks,
    network: {
      ips: activeIps
    },
    battery,
    timestamp: Date.now()
  };
}

const PROTECTED_PROCESS_NAMES = new Set([
  // Windows kernel, security, shell, and service-host processes.
  'system', 'registry', 'idle', 'smss', 'csrss', 'wininit', 'services',
  'lsass', 'winlogon', 'svchost', 'explorer', 'dwm', 'conhost',
  'audiodg', 'fontdrvhost', 'sihost', 'ctfmon', 'taskhostw', 'runtimebroker',
  'searchindexer', 'securityhealthservice', 'msmpeng',
  // Local control-plane and runtime processes so remote Task Manager cannot terminate Your PC itself.
  'node', 'cmd', 'powershell', 'pwsh', 'java', 'python', 'pythonw',
  'adb', 'postgres', 'pg_ctl', 'cloudflared', 'tailscaled', 'tailscale-ipn',
  'ollama', 'ollama app'
]);

/**
 * Fetch real running processes and mark Windows-critical processes as protected.
 */
export async function getRunningProcesses() {
  const psCmd = `Get-Process | Sort-Object @{Expression={if ($_.MainWindowHandle -ne 0) {0} else {1}}}, ProcessName | Select-Object Id, ProcessName, CPU, WorkingSet64, Responding, MainWindowHandle, MainWindowTitle | ConvertTo-Json -Compress`;
  try {
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], {
      windowsHide: true, timeout: 12000, maxBuffer: 2 * 1024 * 1024, encoding: 'utf8'
    });
    const parsed = JSON.parse(stdout.trim());
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list.map(p => {
      const name = String(p.ProcessName || '').toLowerCase();
      const protectedProcess = Number(p.Id) <= 4 || PROTECTED_PROCESS_NAMES.has(name);
      return {
        pid: Number(p.Id),
        name: p.ProcessName,
        cpu: Math.round((p.CPU || 0) * 10) / 10,
        memoryMB: Math.round((p.WorkingSet64 || 0) / (1024 * 1024)),
        responding: p.Responding !== false,
        windowTitle: String(p.MainWindowTitle || ''),
        hasWindow: Number(p.MainWindowHandle || 0) !== 0,
        protected: protectedProcess,
        canTerminate: !protectedProcess
      };
    });
  } catch (err) {
    throw new Error('Failed to query processes: ' + err.message);
  }
}

/**
 * End either one selected PID or the complete application process group.
 * Application scope is intentionally explicit because it closes every window
 * and child process belonging to that executable.
 */
export async function killProcess(pid, scope = 'process') {
  const targetPid = Number(pid);
  if (!Number.isSafeInteger(targetPid) || targetPid <= 4 || targetPid === process.pid) {
    throw new Error('A valid non-system process ID is required');
  }
  if (!['process', 'application'].includes(scope)) {
    throw new Error('Unsupported termination scope');
  }

  const query = `$p = Get-Process -Id ${targetPid} -ErrorAction Stop; $p.ProcessName`;
  let stdout;
  try {
    ({ stdout } = await execFileAsync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', query], {
      windowsHide: true, timeout: 10000, maxBuffer: 16384, encoding: 'utf8'
    }));
  } catch {
    throw new Error(`Process PID ${targetPid} was not found or has already exited`);
  }
  const processName = stdout.trim().toLowerCase();
  if (!/^[a-z0-9_.-]+$/.test(processName)) throw new Error('Windows returned an invalid process name');
  if (PROTECTED_PROCESS_NAMES.has(processName)) {
    throw new Error('This Windows system process is protected by Your PC');
  }

  const imageName = processName + '.exe';
  const targets = scope === 'application'
    ? ['/IM', imageName, '/T']
    : ['/PID', String(targetPid)];
  const verifyScript = scope === 'application'
    ? `if (Get-Process -Name '${processName}' -ErrorAction SilentlyContinue) { 'RUNNING' } else { 'STOPPED' }`
    : `if (Get-Process -Id ${targetPid} -ErrorAction SilentlyContinue) { 'RUNNING' } else { 'STOPPED' }`;
  const countScript = `@(Get-Process -Name '${processName}' -ErrorAction SilentlyContinue).Count`;
  let affectedCount = 1;
  if (scope === 'application') {
    const count = await execFileAsync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', countScript], {
      windowsHide: true, timeout: 5000, maxBuffer: 4096, encoding: 'utf8'
    });
    affectedCount = Math.max(1, Number.parseInt(count.stdout.trim(), 10) || 1);
  }

  let forced = false;
  try {
    await execFileAsync('taskkill.exe', [...targets], { windowsHide: true, timeout: 8000, maxBuffer: 16384 });
  } catch {
    // A graceful close can fail for background processes; force only the
    // exact PID or explicitly confirmed application image selected by user.
  }

  const verify = async () => execFileAsync('powershell.exe', [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', verifyScript
  ], { windowsHide: true, timeout: 5000, maxBuffer: 4096, encoding: 'utf8' });

  let remaining = await verify();
  if (!remaining.stdout.includes('STOPPED')) {
    const forceTargets = scope === 'application'
      ? ['/F', '/IM', imageName, '/T']
      : ['/F', '/PID', String(targetPid)];
    try {
      await execFileAsync('taskkill.exe', forceTargets, { windowsHide: true, timeout: 10000, maxBuffer: 16384 });
      forced = true;
    } catch {
      // Re-check below: Windows may have exited the process between checks.
    }
    await new Promise(resolve => setTimeout(resolve, 400));
    remaining = await verify();
  }
  if (!remaining.stdout.includes('STOPPED')) {
    throw new Error(scope === 'application'
      ? `Windows could not close all ${processName} processes`
      : `Windows could not stop PID ${targetPid}`);
  }

  return {
    success: true, pid: targetPid, processName, scope,
    affectedCount, forced, verified: true
  };
}
