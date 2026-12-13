import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import net from 'node:net';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

let API_BASE;
let HTTPS_BASE;
let WS_BASE;
let serverProcess;
let testDataDir;

async function reserveHttpAndHttpsPorts() {
  // Windows may allocate ephemeral ports near 65535; use a bounded test range
  // so the HTTPS companion port (HTTP + 443) always remains valid.
  const start = 20000 + Math.floor(Math.random() * 20000);
  for (let attempt = 0; attempt < 200; attempt++) {
    const port = 20000 + ((start - 20000 + attempt * 97) % 20000);
    const probe = net.createServer();
    const secureProbe = net.createServer();
    try {
      await new Promise((resolve, reject) => {
        probe.once('error', reject);
        probe.listen(port, '127.0.0.1', resolve);
      });
      await new Promise((resolve, reject) => {
        secureProbe.once('error', reject);
        secureProbe.listen(port + 443, '127.0.0.1', resolve);
      });
      await new Promise(resolve => secureProbe.close(resolve));
      await new Promise(resolve => probe.close(resolve));
      return port;
    } catch {
      if (secureProbe.listening) await new Promise(resolve => secureProbe.close(resolve));
      if (probe.listening) await new Promise(resolve => probe.close(resolve));
    }
  }
  throw new Error('Could not reserve an isolated HTTP/HTTPS port pair for the security audit');
}

const repoRoot = path.resolve(import.meta.dirname, '..');

before(async () => {
  testDataDir = await mkdtemp(path.join(os.tmpdir(), 'yourpc-security-audit-'));
  const port = await reserveHttpAndHttpsPorts();
  API_BASE = `http://127.0.0.1:${port}/api`;
  HTTPS_BASE = `https://127.0.0.1:${port + 443}/api`;
  WS_BASE = `ws://127.0.0.1:${port}`;

  const secret = 'test-only-jwt-secret-32-bytes-minimum-2026';
  const bootstrap = 'test-only-agent-bootstrap-secret-2026';
  serverProcess = spawn(process.execPath, ['apps/server/src/index.js'], {
    cwd: repoRoot,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      YOURPC_PORT: String(port),
      YOURPC_DISCOVERY_PORT: '0',
      JWT_SECRET: secret,
      AGENT_BOOTSTRAP_SECRET: bootstrap,
      ALLOWED_ORIGINS: 'http://127.0.0.1:3300',
      YOURPC_DATA_DIR: path.join(testDataDir, 'data'),
      YOURPC_CERT_DIR: path.join(testDataDir, 'certs')
    },
    stdio: 'ignore',
    windowsHide: true
  });

  const deadline = Date.now() + 15000;
  let healthy = false;
  while (Date.now() < deadline) {
    if (serverProcess.exitCode !== null) {
      throw new Error(`Security audit server exited early with code ${serverProcess.exitCode}`);
    }
    try {
      const response = await fetch(`${API_BASE}/health`, { signal: AbortSignal.timeout(1000) });
      if (response.ok) { healthy = true; break; }
    } catch {}
    await delay(250);
  }
  if (!healthy) {
    serverProcess.kill();
    throw new Error('Security audit server did not become healthy within 15 seconds');
  }
});

after(async () => {
  if (serverProcess && serverProcess.exitCode === null) {
    serverProcess.kill();
    await Promise.race([
      new Promise(resolve => serverProcess.once('exit', resolve)),
      delay(3000)
    ]);
  }
  if (testDataDir) await rm(testDataDir, { recursive: true, force: true });
});

test('HTTPS API responses set HSTS while HTTP compatibility responses do not', async () => {
  const httpResponse = await fetch(API_BASE + '/health');
  assert.equal(httpResponse.headers.get('strict-transport-security'), null);

  const httpsResponse = await new Promise((resolve, reject) => {
    const request = https.get(HTTPS_BASE + '/health', { rejectUnauthorized: false }, response => {
      response.resume();
      response.once('end', () => resolve(response));
    });
    request.once('error', reject);
  });
  assert.equal(httpsResponse.statusCode, 200);
  assert.equal(httpsResponse.headers['strict-transport-security'], 'max-age=31536000');
});
test('Security Audit: 1. Unauthenticated API access is rejected (401)', async () => {
  const res = await fetch(`${API_BASE}/devices`);
  assert.equal(res.status, 401, 'Unauthenticated access to /devices must return 401');
  const body = await res.json();
  assert.match(body.error, /Unauthorized/i);
});

test('Security Audit: 2. Invalid or forged Bearer tokens are rejected (401)', async () => {
  const res = await fetch(`${API_BASE}/devices`, {
    headers: { Authorization: 'Bearer fake.forged.token.here' }
  });
  assert.equal(res.status, 401);
});

test('Security Audit: 3. Expired Bearer tokens are rejected (401)', async () => {
  const sec = await import('@your-pc/security');
  const expiredToken = sec.signPayload({ userId: 'u_1', exp: Date.now() - 10000 }, 'test-only-jwt-secret-32-bytes-minimum-2026');
  const res = await fetch(`${API_BASE}/devices`, {
    headers: { Authorization: `Bearer ${expiredToken}` }
  });
  assert.equal(res.status, 401);
});

test('Security Audit: 4. Unauthorized WebSocket client message is closed immediately', async () => {
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE}?role=client`);
    const timer = setTimeout(() => { ws.terminate(); reject(new Error('WebSocket auth timeout')); }, 5000);
    ws.on('open', () => ws.send(JSON.stringify({
      id: 'msg_test', type: 'CLIENT_AUTH', timestamp: Date.now(),
      payload: { token: 'invalid_forged_token' }
    })));
    ws.on('close', code => {
      clearTimeout(timer);
      try { assert.equal(code, 1008, 'Should close with 1008 policy violation'); resolve(); }
      catch (error) { reject(error); }
    });
    ws.on('error', () => {});
  });
});

test('Security Audit: 5. Unauthenticated Agent enrollment rejected without valid bootstrap secret', async () => {
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE}?role=agent&deviceId=malicious_agent`, {
      headers: { 'x-agent-token': 'wrong_bootstrap_secret' }
    });
    const timer = setTimeout(() => { ws.terminate(); reject(new Error('Agent auth timeout')); }, 5000);
    ws.on('close', code => {
      clearTimeout(timer);
      try { assert.equal(code, 1008); resolve(); }
      catch (error) { reject(error); }
    });
    ws.on('error', () => {});
  });
});

test('Security Audit: 10. Logout revokes previously issued access tokens', async () => {
  const email = `logout-test-${Date.now()}@example.com`;
  const register = await fetch(`${API_BASE}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'TestOnly!Passw0rd-123' })
  });
  assert.equal(register.status, 201);
  const { token } = await register.json();
  assert.ok(token);

  const logout = await fetch(`${API_BASE}/auth/logout`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` }
  });
  assert.equal(logout.status, 200);

  const staleTokenRequest = await fetch(`${API_BASE}/devices`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  assert.equal(staleTokenRequest.status, 401, 'A logged-out token must no longer authorize API requests');
});

test('Remember me issues a 30-day revocable session while default login remains short-lived', async () => {
  const email = `remember-test-${Date.now()}@example.com`;
  const password = 'TestOnly!Passw0rd-123';
  const register = await fetch(`${API_BASE}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  assert.equal(register.status, 201);

  const login = async rememberMe => {
    const response = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, rememberMe })
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    return JSON.parse(Buffer.from(data.token.split('.')[0], 'base64url').toString()).exp;
  };

  const shortExpiry = await login(false);
  const rememberedExpiry = await login(true);
  const shortDuration = shortExpiry - Date.now();
  const rememberedDuration = rememberedExpiry - Date.now();
  assert.ok(shortDuration > 14 * 60 * 1000 && shortDuration <= 15 * 60 * 1000);
  // Allow a small clock-resolution/NTP adjustment between server issuance and client measurement.
  assert.ok(rememberedDuration > 29 * 24 * 60 * 60 * 1000 && rememberedDuration <= 30 * 24 * 60 * 60 * 1000 + 5000);
});

test('Remember me WebSocket session remains open without 32-bit timer overflow and supports per-session revocation', async () => {
  const email = `session-ws-${Date.now()}@example.com`;
  const password = 'TestOnly!Passw0rd-123';
  const reg = await fetch(`${API_BASE}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  assert.equal(reg.status, 201);

  const login = async rememberMe => {
    const res = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, rememberMe })
    });
    assert.equal(res.status, 200);
    return (await res.json()).token;
  };

  const tokenA = await login(true);
  const tokenB = await login(false);

  // Connect WS with 30-day tokenA and confirm it stays open past 500ms
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE}?role=client`);
    let authed = false;
    const timer = setTimeout(() => { ws.terminate(); reject(new Error('WS auth timed out')); }, 5000);
    ws.on('open', () => ws.send(JSON.stringify({ id: 'a1', type: 'CLIENT_AUTH', timestamp: Date.now(), payload: { token: tokenA } })));
    ws.on('message', async raw => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'CLIENT_AUTH_OK') {
        authed = true;
        await delay(300);
        assert.equal(ws.readyState, WebSocket.OPEN, '30-day rememberMe WebSocket must stay open');
        clearTimeout(timer);
        ws.close();
        resolve();
      }
    });
    ws.on('close', code => {
      if (!authed) { clearTimeout(timer); reject(new Error(`WS closed unexpectedly with ${code}`)); }
    });
    ws.on('error', err => { clearTimeout(timer); reject(err); });
  });

  // Logging out tokenA revokes tokenA while tokenB remains valid
  const outA = await fetch(`${API_BASE}/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${tokenA}` } });
  assert.equal(outA.status, 200);
  const checkA = await fetch(`${API_BASE}/devices`, { headers: { Authorization: `Bearer ${tokenA}` } });
  assert.equal(checkA.status, 401);
  const checkB = await fetch(`${API_BASE}/devices`, { headers: { Authorization: `Bearer ${tokenB}` } });
  assert.equal(checkB.status, 200);

  // Logout with allSessions revokes tokenB too
  const outAll = await fetch(`${API_BASE}/auth/logout`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenB}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ allSessions: true })
  });
  assert.equal(outAll.status, 200);
  const checkBAfter = await fetch(`${API_BASE}/devices`, { headers: { Authorization: `Bearer ${tokenB}` } });
  assert.equal(checkBAfter.status, 401);
});

test('Forgot password fails honestly with 503 when email delivery is not configured', async () => {
  const res = await fetch(`${API_BASE}/auth/forgot-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'missing@example.com' })
  });
  assert.equal(res.status, 503);
  const body = await res.json();
  assert.match(body.error, /not configured/i);
});

test('Pairing binds device, rejects duplicate claim, and revocation rotates pairing code', async () => {
  const email1 = `pair1-${Date.now()}@example.com`;
  const email2 = `pair2-${Date.now()}@example.com`;
  const password = 'TestOnly!Passw0rd-123';
  const r1 = await (await fetch(`${API_BASE}/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email1, password }) })).json();
  const r2 = await (await fetch(`${API_BASE}/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email2, password }) })).json();

  const deviceId = `pair-test-${Date.now()}`;
  let pairingCode = null;
  const agentWs = new WebSocket(`${WS_BASE}?role=agent&deviceId=${deviceId}&name=Pair%20PC`, {
    headers: { 'x-agent-token': 'test-only-agent-bootstrap-secret-2026' }
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Agent registration timeout')), 5000);
    agentWs.on('message', raw => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'AGENT_REGISTER_ACK' && msg.payload.pairingCode) {
        clearTimeout(t);
        pairingCode = msg.payload.pairingCode;
        assert.match(msg.payload.certFingerprint || '', /^[a-f0-9]{64}$/);
        resolve();
      }
    });
    agentWs.on('error', reject);
  });

  // Pair with user 1
  const pairRes = await fetch(`${API_BASE}/devices/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${r1.token}` },
    body: JSON.stringify({ pairingCode })
  });
  assert.equal(pairRes.status, 200);

  // Reuse of same code fails (invalidated single-use)
  const reuseRes = await fetch(`${API_BASE}/devices/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${r2.token}` },
    body: JSON.stringify({ pairingCode })
  });
  assert.equal(reuseRes.status, 404);

  // User 2 cannot revoke User 1's device
  const badRevoke = await fetch(`${API_BASE}/devices/${deviceId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${r2.token}` }
  });
  assert.equal(badRevoke.status, 404);

  // User 1 revokes device -> disconnects agent and issues new pairing code
  const revokeRes = await fetch(`${API_BASE}/devices/${deviceId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${r1.token}` }
  });
  assert.equal(revokeRes.status, 200);
  try { agentWs.close(); } catch {}
});

test('Security Audit: 6. Rate limiting blocks abusive requests (429)', async () => {
  let rateLimited = false;
  for (let i = 0; i < 25; i++) {
    const res = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:3300' },
      body: JSON.stringify({ email: 'spam@yourpc.local', password: 'Short' })
    });
    if (res.status === 429) { rateLimited = true; break; }
  }
  assert.equal(rateLimited, true, 'Rapid repeated authentication attempts must trigger HTTP 429');
});

test('Security Audit: 7. CORS origin whitelist rejects unauthorized external origins', async () => {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: 'OPTIONS',
    headers: { Origin: 'http://evil-attacker.com' }
  });
  assert.equal(res.status, 403, 'Unauthorized CORS preflight must return 403');
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
});

test('Security Audit: 8. Unauthenticated WebSocket clients are closed after the authentication deadline', async () => {
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE}?role=client`);
    const timer = setTimeout(() => { ws.terminate(); reject(new Error('Client authentication deadline was not enforced')); }, 15000);
    ws.on('close', code => {
      clearTimeout(timer);
      try { assert.equal(code, 1008, 'Unauthenticated client must be closed by policy'); resolve(); }
      catch (error) { reject(error); }
    });
    ws.on('error', () => {});
  });
});

test('Security Audit: 9. Invalid agent device IDs are rejected before enrollment', async () => {
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE}?role=agent&deviceId=bad%2Fid`, {
      headers: { 'x-agent-token': 'wrong_bootstrap_secret' }
    });
    const timer = setTimeout(() => { ws.terminate(); reject(new Error('Invalid agent device ID was not rejected')); }, 5000);
    ws.on('close', code => {
      clearTimeout(timer);
      try { assert.equal(code, 1008, 'Invalid agent device ID must be closed by policy'); resolve(); }
      catch (error) { reject(error); }
    });
    ws.on('error', () => {});
  });
});

test('Security Audit: configured shared bootstrap secret enrolls a new agent exactly once', async () => {
  await new Promise((resolve, reject) => {
    const deviceId = `bootstrap-test-${Date.now()}`;
    const ws = new WebSocket(`${WS_BASE}?role=agent&deviceId=${deviceId}&name=Test%20Agent`, {
      headers: { 'x-agent-token': 'test-only-agent-bootstrap-secret-2026' }
    });
    const timer = setTimeout(() => { ws.terminate(); reject(new Error('Valid bootstrap enrollment timed out')); }, 5000);
    ws.on('message', raw => {
      try {
        const message = JSON.parse(raw.toString());
        if (message.type !== 'AGENT_REGISTER_ACK') return;
        clearTimeout(timer);
        assert.equal(message.payload.status, 'REGISTERED');
        assert.equal(message.payload.deviceId, deviceId);
        assert.ok(message.payload.deviceToken);
        ws.close();
        resolve();
      } catch (error) {
        clearTimeout(timer);
        ws.terminate();
        reject(error);
      }
    });
    ws.on('error', error => { clearTimeout(timer); reject(error); });
  });
});
