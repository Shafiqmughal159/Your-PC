import { WebSocket } from 'ws';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import {
  MessageTypes,
  createEnvelope,
  validateEnvelope
} from '@your-pc/protocol';
import { getSystemTelemetry, getRunningProcesses, killProcess } from './telemetry.js';
import {
  moveMouse,
  clickMouse,
  scrollMouse,
  sendKeystrokes,
  sendSpecialKey,
  getClipboard,
  setClipboard
} from './input.js';
import {
  launchApplication,
  closeApplication,
  getBrowserInfo,
  executeTerminalCommand,
  listDirectory,
  readFileContent,
  writeFileContent,
  createDirectory,
  renameTarget,
  copyTarget,
  deleteTargetFile,
  executePowerAction,
  setVolume
} from './controller.js';
import { runDiagnostics } from './doctor.js';
import { generatePairingQr, formatPairingBanner } from './qr.js';
import { handleAssistantRequest } from './assistant.js';

const RELAY_URL = process.env.RELAY_URL || 'ws://localhost:4000';
const AGENT_ID = process.env.AGENT_ID || ('pc_' + os.hostname().toLowerCase().replace(/[^a-z0-9]/g, ''));
const AGENT_NAME = process.env.AGENT_NAME || os.hostname();
const credentialDirectory = path.join(process.env.LOCALAPPDATA || os.homedir(), 'YourPC');
const credentialFile = path.join(credentialDirectory, 'agent-credentials.json');

function loadAgentToken() {
  try {
    const saved = JSON.parse(fs.readFileSync(credentialFile, 'utf8'));
    return typeof saved.deviceToken === 'string' ? saved.deviceToken : null;
  } catch { return null; }
}

let agentToken = loadAgentToken() || process.env.AGENT_BOOTSTRAP_SECRET || '';

function saveAgentToken(token) {
  fs.mkdirSync(credentialDirectory, { recursive: true });
  const temp = credentialFile + '.tmp';
  fs.writeFileSync(temp, JSON.stringify({ deviceToken: token, savedAt: new Date().toISOString() }), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(temp, credentialFile);
}

let ws = null;
let reconnectTimer = null;
let metricsInterval = null;
let currentPairingCode = null;
let isPaired = false;
let pairedOwnerUserId = null;
let metricsSubscribed = false;

console.log('====================================================');
console.log(`[Your-PC Windows Agent] Initializing for ${AGENT_NAME}`);
console.log(`Target Relay: ${RELAY_URL}`);
console.log('====================================================');

function getPrimaryLanIp() {
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    if (!list) continue;
    for (const iface of list) {
      if (!iface.internal && iface.family === 'IPv4') {
        return iface.address;
      }
    }
  }
  return '127.0.0.1';
}

export function connectRelay() {
  if (reconnectTimer) clearTimeout(reconnectTimer);

  if (!agentToken) {
    console.error('[Agent] Missing AGENT_BOOTSTRAP_SECRET and no saved device credential. Configure the bootstrap secret before first enrollment.');
    return;
  }
  const relay = new URL(RELAY_URL);
  const host = relay.hostname.toLowerCase();
  const localOrPrivate = host === 'localhost' || host === '::1' || host === '127.0.0.1' || host.startsWith('127.') || host.startsWith('10.') || host.startsWith('192.168.') || /^172\.(1[6-9]|2[0-9]|3[01])\./.test(host);
  if (relay.protocol !== 'wss:' && !localOrPrivate) {
    console.error('[Security] Remote relay connections require wss://. Plain ws:// is permitted only for local/private-network development.');
    return;
  }
  const connectUrl = `${RELAY_URL}?role=agent&deviceId=${encodeURIComponent(AGENT_ID)}&name=${encodeURIComponent(AGENT_NAME)}`;
  console.log(`Connecting to relay: ${relay.origin}...`);
  ws = new WebSocket(connectUrl, {
    headers: { 'x-agent-token': agentToken },
    rejectUnauthorized: true // Require a trusted certificate for every WSS relay
  });

  ws.on('open', () => {
    console.log('[Agent] Connected to relay successfully.');
    // Broadcast telemetry periodically only when paired or explicitly subscribed to minimize idle CPU/PowerShell work.
    if (metricsInterval) clearInterval(metricsInterval);
    metricsInterval = setInterval(async () => {
      try {
        if (ws && ws.readyState === WebSocket.OPEN && (isPaired || metricsSubscribed)) {
          const telemetry = await getSystemTelemetry();
          ws.send(JSON.stringify(createEnvelope(MessageTypes.SYSTEM_METRICS_REPORT, telemetry)));
        }
      } catch (err) {
        console.error('Error broadcasting telemetry:', err.message);
      }
    }, 5000);
  });

  ws.on('message', async (raw) => {
    let incomingCorrelationId = null;
    try {
      const envelope = JSON.parse(raw.toString());
      const validation = validateEnvelope(envelope);
      if (!validation.valid) return;

      const { type, id: correlationId } = envelope;
      const payload = envelope.payload && typeof envelope.payload === 'object' ? envelope.payload : {};
      incomingCorrelationId = correlationId;

      // 1. Registration Ack from server
      if (type === MessageTypes.AGENT_REGISTER_ACK) {
        currentPairingCode = payload.pairingCode;
        if (payload.deviceToken) {
          saveAgentToken(payload.deviceToken);
          agentToken = payload.deviceToken;
        }

        if (payload.status === 'PAIRED_SUCCESSFULLY') {
          isPaired = true;
          pairedOwnerUserId = payload.pairedUserId || null;
          console.log('\n================================================================================');
          console.log(`>>> PAIRING CONFIRMED! Paired with account: ${payload.pairedUserEmail || 'Authorized User'}`);
          console.log('>>> Your Windows PC is now securely controlled by your paired mobile app.');
          console.log('================================================================================\n');
          return;
        }

        if (payload.status === 'REVOKED') {
          isPaired = false;
          pairedOwnerUserId = null;
          metricsSubscribed = false;
          console.log('\n[Security] Device access was REVOKED. Pairing code reset.');
        }

        if (currentPairingCode) {
          isPaired = false;
          pairedOwnerUserId = null;
          const hostIp = getPrimaryLanIp();
          const serverUrl = `https://${hostIp}:4443`;
          const { terminalQr } = await generatePairingQr({
            serverUrl,
            pairingCode: currentPairingCode,
            expiresAt: payload.pairingExpiresAt || (Date.now() + 300000),
            certFingerprint: payload.certFingerprint || '',
            pcName: AGENT_NAME
          });

          const banner = formatPairingBanner({
            pcName: AGENT_NAME,
            hostIp,
            pairingCode: currentPairingCode,
            expiresAt: payload.pairingExpiresAt || (Date.now() + 300000),
            terminalQr
          });
          console.log('\n' + banner + '\n');
        } else {
          isPaired = true;
          pairedOwnerUserId = payload.pairedUserId || null;
          console.log(`\n[Agent] Status: DEVICE ALREADY PAIRED AND ACTIVE (Owner: Authenticated)\n`);
        }
        return;
      }

      if (!isPaired && type !== MessageTypes.DOCTOR_RUN_TESTS) {
        if (correlationId) {
          ws.send(JSON.stringify(createEnvelope(MessageTypes.PROTOCOL_ERROR, { error: 'This PC is not paired yet. Pair the device before sending remote commands.' }, correlationId)));
        }
        return;
      }

      // Telemetry subscription controls
      if (type === MessageTypes.SYSTEM_METRICS_SUBSCRIBE) {
        metricsSubscribed = true;
        const telemetry = await getSystemTelemetry();
        ws.send(JSON.stringify(createEnvelope(MessageTypes.SYSTEM_METRICS_REPORT, telemetry, correlationId)));
        return;
      }
      if (type === MessageTypes.SYSTEM_METRICS_UNSUBSCRIBE) {
        metricsSubscribed = false;
        return;
      }

      // Your PC AI assistant: the model is local; device actions are deterministic and allow-listed.
      if (type === MessageTypes.AI_AGENT_REQUEST) {
        const result = await handleAssistantRequest(payload.prompt);
        ws.send(JSON.stringify(createEnvelope(MessageTypes.AI_AGENT_RESPONSE, result, correlationId)));
        return;
      }

      // 2. Mouse Controls
      if (type === MessageTypes.INPUT_MOUSE_MOVE) {
        await moveMouse(payload.dx, payload.dy, payload.absolute);
      } else if (type === MessageTypes.INPUT_MOUSE_CLICK) {
        await clickMouse(payload.button, payload.doubleClick);
      } else if (type === MessageTypes.INPUT_MOUSE_SCROLL) {
        await scrollMouse(payload.delta);
      }

      // 3. Keyboard
      else if (type === MessageTypes.INPUT_KEYBOARD_TYPE) {
        await sendKeystrokes(payload.text);
      } else if (type === MessageTypes.INPUT_KEYBOARD_KEY) {
        await sendSpecialKey(payload.key);
      }

      // 4. Clipboard
      else if (type === MessageTypes.CLIPBOARD_READ) {
        const data = await getClipboard();
        ws.send(JSON.stringify(createEnvelope(MessageTypes.CLIPBOARD_RESULT, data, correlationId)));
      } else if (type === MessageTypes.CLIPBOARD_WRITE) {
        await setClipboard(payload.text);
        ws.send(JSON.stringify(createEnvelope(MessageTypes.CLIPBOARD_RESULT, { success: true }, correlationId)));
      }

      // 5. Apps & Processes
      else if (type === MessageTypes.APP_LAUNCH) {
        const res = await launchApplication(payload.app);
        ws.send(JSON.stringify(createEnvelope(MessageTypes.APP_LAUNCH, res, correlationId)));
      } else if (type === MessageTypes.APP_CLOSE) {
        const res = await closeApplication(payload.app);
        ws.send(JSON.stringify(createEnvelope(MessageTypes.APP_CLOSE, res, correlationId)));
      } else if (type === MessageTypes.BROWSER_INFO_REQUEST) {
        const res = await getBrowserInfo();
        ws.send(JSON.stringify(createEnvelope(MessageTypes.BROWSER_INFO_RESPONSE, res, correlationId)));
      } else if (type === MessageTypes.PROCESS_LIST_REQUEST) {
        const list = await getRunningProcesses();
        ws.send(JSON.stringify(createEnvelope(MessageTypes.PROCESS_LIST_RESPONSE, { processes: list }, correlationId)));
      } else if (type === MessageTypes.PROCESS_KILL_REQUEST) {
        const res = await killProcess(payload.pid, payload.scope || 'process');
        ws.send(JSON.stringify(createEnvelope(MessageTypes.PROCESS_KILL_RESPONSE, res, correlationId)));
      }

      // 6. Terminals (CMD & PowerShell)
      else if (type === MessageTypes.CMD_EXECUTE) {
        const res = await executeTerminalCommand('cmd', payload.command, payload.confirmed);
        ws.send(JSON.stringify(createEnvelope(MessageTypes.CMD_RESPONSE, res, correlationId)));
      } else if (type === MessageTypes.POWERSHELL_EXECUTE) {
        const res = await executeTerminalCommand('powershell', payload.command, payload.confirmed);
        ws.send(JSON.stringify(createEnvelope(MessageTypes.POWERSHELL_RESPONSE, res, correlationId)));
      }

      // 7. File System Operations
      else if (type === MessageTypes.FILE_LIST_REQUEST) {
        const res = await listDirectory(payload.path, envelope.senderUser, { ownerUserId: pairedOwnerUserId || undefined });
        ws.send(JSON.stringify(createEnvelope(MessageTypes.FILE_LIST_RESPONSE, res, correlationId)));
      } else if (type === MessageTypes.FILE_READ_REQUEST) {
        const res = await readFileContent(payload.path, envelope.senderUser, undefined, { ownerUserId: pairedOwnerUserId || undefined });
        ws.send(JSON.stringify(createEnvelope(MessageTypes.FILE_READ_RESPONSE, res, correlationId)));
      } else if (type === MessageTypes.FILE_WRITE_REQUEST) {
        const res = await writeFileContent(payload.path, payload.contentBase64, envelope.senderUser, { ownerUserId: pairedOwnerUserId || undefined });
        ws.send(JSON.stringify(createEnvelope(MessageTypes.FILE_WRITE_RESPONSE, res, correlationId)));
      } else if (type === MessageTypes.FILE_MKDIR_REQUEST) {
        const res = await createDirectory(payload.path, envelope.senderUser, { ownerUserId: pairedOwnerUserId || undefined });
        ws.send(JSON.stringify(createEnvelope(MessageTypes.FILE_MKDIR_RESPONSE, res, correlationId)));
      } else if (type === MessageTypes.FILE_RENAME_REQUEST) {
        const res = await renameTarget(payload.oldPath, payload.newPath, envelope.senderUser, { ownerUserId: pairedOwnerUserId || undefined });
        ws.send(JSON.stringify(createEnvelope(MessageTypes.FILE_RENAME_RESPONSE, res, correlationId)));
      } else if (type === MessageTypes.FILE_COPY_REQUEST) {
        const res = await copyTarget(payload.sourcePath, payload.targetPath, envelope.senderUser, { ownerUserId: pairedOwnerUserId || undefined });
        ws.send(JSON.stringify(createEnvelope(MessageTypes.FILE_COPY_RESPONSE, res, correlationId)));
      } else if (type === MessageTypes.FILE_DELETE_REQUEST) {
        const res = await deleteTargetFile(payload.path, payload.confirmed === true, envelope.senderUser, { ownerUserId: pairedOwnerUserId || undefined });
        ws.send(JSON.stringify(createEnvelope(MessageTypes.FILE_DELETE_RESPONSE, res, correlationId)));
      }

      // 8. Power Actions & Volume
      else if (type === MessageTypes.POWER_LOCK) {
        try {
          const res = await executePowerAction('lock', true);
          ws.send(JSON.stringify(createEnvelope(MessageTypes.POWER_RESPONSE, res, correlationId)));
        } catch (error) {
          ws.send(JSON.stringify(createEnvelope(MessageTypes.POWER_RESPONSE, { success: false, action: 'LOCK', message: String(error.message || error).slice(0, 300) }, correlationId)));
        }
      } else if (type === MessageTypes.POWER_RESTART) {
        try {
          const res = await executePowerAction('restart', payload.confirmed === true);
          ws.send(JSON.stringify(createEnvelope(MessageTypes.POWER_RESPONSE, res, correlationId)));
        } catch (error) {
          ws.send(JSON.stringify(createEnvelope(MessageTypes.POWER_RESPONSE, { success: false, action: 'RESTART', message: String(error.message || error).slice(0, 300) }, correlationId)));
        }
      } else if (type === MessageTypes.POWER_SHUTDOWN) {
        try {
          const res = await executePowerAction('shutdown', payload.confirmed === true);
          ws.send(JSON.stringify(createEnvelope(MessageTypes.POWER_RESPONSE, res, correlationId)));
        } catch (error) {
          ws.send(JSON.stringify(createEnvelope(MessageTypes.POWER_RESPONSE, { success: false, action: 'SHUTDOWN', message: String(error.message || error).slice(0, 300) }, correlationId)));
        }
      } else if (type === MessageTypes.VOLUME_SET) {
        const res = await setVolume(payload.level);
        ws.send(JSON.stringify(createEnvelope(MessageTypes.VOLUME_RESPONSE, res, correlationId)));
      }

      // 9. Diagnostics / Connection Doctor
      else if (type === MessageTypes.DOCTOR_RUN_TESTS) {
        const report = await runDiagnostics({ isPaired: payload?.isPaired === true });
        ws.send(JSON.stringify(createEnvelope(MessageTypes.DOCTOR_REPORT, report, correlationId)));
      }
    } catch (err) {
      console.error('Agent message handler error:', err.message);
      if (incomingCorrelationId) {
        ws.send(JSON.stringify(createEnvelope(MessageTypes.PROTOCOL_ERROR, { error: err.message }, incomingCorrelationId)));
      }
    }
  });

  ws.on('close', (code, reason) => {
    console.warn(`[Agent] Relay connection lost (${code} - ${reason.toString() || 'no reason'}). Reconnecting in 3s...`);
    if (metricsInterval) clearInterval(metricsInterval);
    reconnectTimer = setTimeout(connectRelay, 3000);
  });

  ws.on('error', (err) => {
    console.error('[Agent] WebSocket error:', err.message);
    try { ws.close(); } catch {}
  });
}

// Auto-start if invoked directly
if (process.argv[1] && process.argv[1].endsWith('index.js')) {
  connectRelay();
}
