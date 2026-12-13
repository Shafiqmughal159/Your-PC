import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { generatePairingCode } from '@your-pc/security';
import { generatePairingQr } from '../apps/windows-agent/src/qr.js';
import dgram from 'node:dgram';

// Bind the test responder to an OS-assigned UDP port so tests can run while
// the real Your PC service is listening on UDP 4011.
process.env.YOURPC_DISCOVERY_PORT = '0';
const {
  startDiscoveryResponder,
  DISCOVERY_MAGIC,
  DISCOVERY_RESPONSE_MAGIC,
  selectLocalIpv4Address
} = await import('../apps/server/src/discovery.js');

describe('Automatic Discovery & QR Pairing Tests', () => {
  let discoveryService;

  before(async () => {
    discoveryService = startDiscoveryResponder({
      pcName: 'Test-PC',
      httpsPort: 4443,
      webPort: 3301,
      certFingerprint: 'a'.repeat(64),
      protocolVersion: '1.0',
      isReady: () => true,
      port: 0
    });
    await discoveryService.ready;
  });

  after(() => {
    if (discoveryService) discoveryService.close();
  });

  test('Discovery selects the Wi-Fi adapter matching the phone subnet, not a VPN adapter', () => {
    const interfaces = {
      vpn: [{ address: '198.51.100.119', netmask: '255.255.255.255', family: 'IPv4', internal: false }],
      wifi: [{ address: '192.0.2.10', netmask: '255.255.255.0', family: 'IPv4', internal: false }]
    };
    assert.equal(selectLocalIpv4Address('192.0.2.11', interfaces), '192.0.2.10');
    assert.equal(selectLocalIpv4Address('203.0.113.40', interfaces), null);
  });

  test('1. UDP Discovery query receives valid response with PC details and cert fingerprint', async () => {
    const client = dgram.createSocket('udp4');
    const responsePromise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        client.close();
        reject(new Error('Discovery timeout'));
      }, 3000);
      client.on('message', msg => {
        clearTimeout(timer);
        client.close();
        resolve(JSON.parse(msg.toString('utf8')));
      });
    });

    client.bind(0, '127.0.0.1', () => {
      const msg = Buffer.from(DISCOVERY_MAGIC);
      client.send(msg, 0, msg.length, discoveryService.port, '127.0.0.1');
    });

    const res = await responsePromise;
    assert.equal(res.magic, DISCOVERY_RESPONSE_MAGIC);
    assert.ok(typeof res.pcName === 'string' && res.pcName.length > 0);
    assert.equal(res.httpsPort, 4443);
    assert.equal(res.webPort, 3301);
    assert.equal(res.ready, true);
    assert.match(res.certFingerprint, /^[a-f0-9]{64}$/);
    assert.equal(res.protocolVersion, '1.0');
    assert.ok(res.host);
  });

  test('2. QR Code generator produces valid yourpc:// payload and terminal rendering', async () => {
    const pairingCode = generatePairingCode();
    const expiresAt = Date.now() + 300000;
    const qrData = await generatePairingQr({
      serverUrl: 'https://192.0.2.10:4443',
      pairingCode,
      expiresAt,
      certFingerprint: 'a'.repeat(64),
      pcName: 'My-Windows-PC'
    });

    assert.ok(qrData.qrString.startsWith('yourpc://pair?'));
    assert.ok(qrData.qrString.includes(`code=${pairingCode}`));
    assert.ok(qrData.qrString.includes('server=https%3A%2F%2F192.0.2.10%3A4443'));
    assert.ok(qrData.terminalQr.length > 50);
  });

  test('3. Discovery response never leaks credentials, pairing codes, or tokens', async () => {
    const client = dgram.createSocket('udp4');
    const responsePromise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        client.close();
        reject(new Error('Discovery timeout'));
      }, 3000);
      client.on('message', msg => {
        clearTimeout(timer);
        client.close();
        resolve(JSON.parse(msg.toString('utf8')));
      });
    });

    client.bind(0, '127.0.0.1', () => {
      const msg = Buffer.from(DISCOVERY_MAGIC);
      client.send(msg, 0, msg.length, discoveryService.port, '127.0.0.1');
    });

    const res = await responsePromise;
    assert.equal(res.pairingCode, undefined);
    assert.equal(res.token, undefined);
    assert.equal(res.bootstrapSecret, undefined);
    assert.equal(res.password, undefined);
  });
});
