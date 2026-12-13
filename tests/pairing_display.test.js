import test from 'node:test';
import assert from 'node:assert/strict';
import { formatPairingBanner } from '../apps/windows-agent/src/qr.js';

test('Windows agent pairing banner tells users to enter the eight-character code in the phone app', () => {
  const banner = formatPairingBanner({
    pcName: 'Test PC',
    hostIp: '192.0.2.10',
    pairingCode: 'A2BC3D4E',
    expiresAt: Date.now() + 5 * 60 * 1000,
    terminalQr: '[test QR]'
  });

  assert.match(banner, /ENTER THIS 8-CHARACTER CODE IN THE YOUR PC PHONE APP/);
  assert.match(banner, /PAIRING CODE : \[\s*A2BC3D4E\s*\]/);
  assert.match(banner, /open Your PC > Pair PC, then enter the code above/);
  assert.match(banner, /single-use/);
});

test('Windows startup scripts launch the agent in a visible console with a unique process marker', async () => {
  const { readFile } = await import('node:fs/promises');
  const startAll = await readFile(new URL('../scripts/start-all.ps1', import.meta.url), 'utf8');
  const autoStart = await readFile(new URL('../scripts/start-windows-agent.ps1', import.meta.url), 'utf8');

  assert.match(startAll, /Start-NodeComponent 'Windows agent' \$agentDir -Visible -Agent/);
  assert.match(startAll, /--yourpc-agent/);
  assert.match(startAll, /-RestartAgent/);
  assert.match(autoStart, /--yourpc-agent/);
  assert.match(autoStart, /-WindowStyle Normal/);
});
