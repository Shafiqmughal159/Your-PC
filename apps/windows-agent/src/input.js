import { spawn } from 'node:child_process';
import readline from 'node:readline';

const WORKER_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class YourPcInput {
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(int flags, int dx, int dy, int data, int extra);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
}
"@
[Console]::Out.WriteLine('READY')
[Console]::Out.Flush()

while ($null -ne ($line = [Console]::In.ReadLine())) {
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  $reqId = ''
  try {
    $cmd = $line | ConvertFrom-Json
    $reqId = [string]$cmd.id
    $result = @{}
    switch ([string]$cmd.op) {
      'move' {
        $dx = [int]$cmd.dx
        $dy = [int]$cmd.dy
        if ([bool]$cmd.absolute) {
          if (-not [YourPcInput]::SetCursorPos($dx, $dy)) { throw 'SetCursorPos failed; verify the agent is running in the signed-in interactive Windows session.' }
        } else {
          $p = New-Object YourPcInput+POINT
          if (-not [YourPcInput]::GetCursorPos([ref]$p)) { throw 'GetCursorPos failed in the agent Windows session.' }
          if (-not [YourPcInput]::SetCursorPos($p.X + $dx, $p.Y + $dy)) { throw 'SetCursorPos failed; verify the agent is running in the signed-in interactive Windows session.' }
        }
      }
      'click' {
        $down = [int]$cmd.down
        $up = [int]$cmd.up
        [YourPcInput]::mouse_event($down, 0, 0, 0, 0)
        [YourPcInput]::mouse_event($up, 0, 0, 0, 0)
        if ([bool]$cmd.twice) {
          Start-Sleep -Milliseconds 100
          [YourPcInput]::mouse_event($down, 0, 0, 0, 0)
          [YourPcInput]::mouse_event($up, 0, 0, 0, 0)
        }
      }
      'scroll' {
        [YourPcInput]::mouse_event(0x0800, 0, 0, [int]$cmd.delta, 0)
      }
      'keys' {
        [System.Windows.Forms.SendKeys]::SendWait([string]$cmd.keys)
      }
      'get_clipboard' {
        $clip = Get-Clipboard -Raw -ErrorAction Stop
        $result = @{ text = [string]$clip }
      }
      'set_clipboard' {
        Set-Clipboard -Value ([string]$cmd.text)
      }
      default {
        throw "Unsupported input operation: $($cmd.op)"
      }
    }
    $resp = @{ id = $reqId; ok = $true; data = $result } | ConvertTo-Json -Compress
    [Console]::Out.WriteLine($resp)
    [Console]::Out.Flush()
  } catch {
    $errResp = @{ id = $reqId; ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress
    [Console]::Out.WriteLine($errResp)
    [Console]::Out.Flush()
  }
}
`;

let worker = null;
let workerReadyPromise = null;
let requestCounter = 0;
const pendingRequests = new Map();

function resetWorker(err) {
  const message = err?.message || 'Input worker disconnected';
  for (const [, pending] of pendingRequests) {
    clearTimeout(pending.timer);
    pending.reject(new Error(message));
  }
  pendingRequests.clear();
  worker = null;
  workerReadyPromise = null;
}

function ensureWorker() {
  if (worker && workerReadyPromise) return workerReadyPromise;

  const encoded = Buffer.from(WORKER_SCRIPT, 'utf16le').toString('base64');
  const child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe']
  });
  worker = child;

  workerReadyPromise = new Promise((resolve, reject) => {
    let initialized = false;
    const initTimer = setTimeout(() => {
      if (!initialized) {
        try { child.kill(); } catch {}
        reject(new Error('Windows input worker timed out during initialization'));
      }
    }, 15000);
    initTimer.unref?.();

    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    rl.on('line', line => {
      const trimmed = line.trim();
      if (!trimmed) return;
      if (!initialized) {
        if (trimmed === 'READY') {
          initialized = true;
          clearTimeout(initTimer);
          resolve(child);
        }
        return;
      }
      try {
        const msg = JSON.parse(trimmed);
        const entry = pendingRequests.get(msg.id);
        if (!entry) return;
        pendingRequests.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.ok) entry.resolve(msg.data || {});
        else entry.reject(new Error(msg.error || 'Windows input command failed'));
      } catch {
        // Ignore non-JSON diagnostic lines
      }
    });

    child.once('exit', code => {
      clearTimeout(initTimer);
      if (!initialized) reject(new Error(`Windows input worker exited with code ${code}`));
      resetWorker(new Error(`Windows input worker exited (${code})`));
    });
    child.once('error', err => {
      clearTimeout(initTimer);
      if (!initialized) reject(err);
      resetWorker(err);
    });
  });

  return workerReadyPromise;
}

async function sendWorkerCommand(payload, timeoutMs = 10000) {
  const child = await ensureWorker();
  const id = String(++requestCounter);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingRequests.delete(id);
      reject(new Error('Windows input operation timed out'));
    }, timeoutMs);
    timer.unref?.();
    pendingRequests.set(id, { resolve, reject, timer });
    try {
      child.stdin.write(JSON.stringify({ id, ...payload }) + '\n', 'utf8');
    } catch (err) {
      clearTimeout(timer);
      pendingRequests.delete(id);
      reject(err);
    }
  });
}

export async function moveMouse(deltaX, deltaY, absolute = false) {
  const dx = Math.max(-3000, Math.min(3000, Number.parseInt(deltaX, 10) || 0));
  const dy = Math.max(-3000, Math.min(3000, Number.parseInt(deltaY, 10) || 0));
  await sendWorkerCommand({ op: 'move', dx, dy, absolute: absolute === true });
  return { success: true };
}

export async function clickMouse(button = 'left', doubleClick = false) {
  const flags = {
    left: [0x0002, 0x0004],
    right: [0x0008, 0x0010],
    middle: [0x0020, 0x0040]
  };
  const pair = flags[String(button).toLowerCase()];
  if (!pair) throw new Error('Unsupported mouse button');
  await sendWorkerCommand({ op: 'click', down: pair[0], up: pair[1], twice: doubleClick === true });
  return { success: true };
}

export async function scrollMouse(scrollDelta) {
  const delta = Math.max(-1200, Math.min(1200, Number.parseInt(scrollDelta, 10) || 0));
  await sendWorkerCommand({ op: 'scroll', delta });
  return { success: true };
}

export async function sendKeystrokes(text) {
  if (typeof text !== 'string' || text.length > 2000) throw new Error('Keyboard text must be at most 2000 characters');
  if (!text) return { success: true };
  const escaped = text.replace(/([+^%~(){}])/g, '{$1}');
  await sendWorkerCommand({ op: 'keys', keys: escaped });
  return { success: true };
}

export async function sendSpecialKey(keyName) {
  const keyMap = {
    ENTER: '{ENTER}', BACKSPACE: '{BACKSPACE}', TAB: '{TAB}', ESCAPE: '{ESC}',
    UP: '{UP}', DOWN: '{DOWN}', LEFT: '{LEFT}', RIGHT: '{RIGHT}',
    DELETE: '{DELETE}', HOME: '{HOME}', END: '{END}', PAGEUP: '{PGUP}',
    PAGEDOWN: '{PGDN}', SPACE: ' ', F1: '{F1}', F2: '{F2}', F3: '{F3}',
    F4: '{F4}', F5: '{F5}', F6: '{F6}', F7: '{F7}', F8: '{F8}',
    F9: '{F9}', F10: '{F10}', F11: '{F11}', F12: '{F12}'
  };
  const key = keyMap[String(keyName).toUpperCase()];
  if (!key) throw new Error('Unsupported special key');
  await sendWorkerCommand({ op: 'keys', keys: key });
  return { success: true };
}

export async function getClipboard() {
  const data = await sendWorkerCommand({ op: 'get_clipboard' });
  return { text: String(data.text || '').slice(0, 100000) };
}

export async function setClipboard(text) {
  if (typeof text !== 'string' || text.length > 100000) throw new Error('Clipboard text must be at most 100000 characters');
  await sendWorkerCommand({ op: 'set_clipboard', text });
  return { success: true };
}
