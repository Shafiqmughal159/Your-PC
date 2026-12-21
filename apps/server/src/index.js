import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import url from 'node:url';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  hashPassword,
  verifyPassword,
  generateSecureToken,
  generatePairingCode,
  hashOpaqueToken,
  signPayload,
  verifySignedPayload
} from '@your-pc/security';
import {
  MessageTypes,
  createEnvelope,
  validateEnvelope
} from '@your-pc/protocol';
import { store } from './store.js';
import os from 'node:os';
import { sendPasswordResetEmail, isEmailConfigured } from './mailer.js';
import { startDiscoveryResponder, getLocalIpv4Addresses } from './discovery.js';
import { getOrCreateTlsCertificate } from './tls.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const certDir = path.resolve(process.env.YOURPC_CERT_DIR || path.resolve(here, '../certs'));

const PORT = Number(process.env.YOURPC_PORT || 4000);
const WEB_PORT = Number(process.env.WEB_PORT || 3300);
const WEB_HTTPS_PORT = Number(process.env.WEB_HTTPS_PORT || 3301);
const HOST = process.env.HOST || '0.0.0.0';
const JWT_SECRET = process.env.JWT_SECRET || (process.env.NODE_ENV === 'production' ? (() => { throw new Error('JWT_SECRET must be configured with at least 32 random bytes'); })() : generateSecureToken(32));
if (process.env.NODE_ENV === 'production' && Buffer.byteLength(JWT_SECRET, 'utf8') < 32) {
  throw new Error('JWT_SECRET must be configured with at least 32 bytes in production');
}
const AGENT_BOOTSTRAP_SECRET = process.env.AGENT_BOOTSTRAP_SECRET || '';
let activeCertFingerprint = '';

// Detect local LAN IPs automatically so Android clients on the same Wi-Fi are permitted dynamically
const detectedIps = getLocalIpv4Addresses();
const defaultOrigins = [
  'http://localhost:' + WEB_PORT,
  'http://127.0.0.1:' + WEB_PORT,
  'https://localhost:' + WEB_PORT,
  'https://127.0.0.1:' + WEB_PORT,
  'https://localhost:' + WEB_HTTPS_PORT,
  'https://127.0.0.1:' + WEB_HTTPS_PORT,
  ...detectedIps.map(ip => 'http://' + ip + ':' + WEB_PORT),
  ...detectedIps.map(ip => 'https://' + ip + ':' + WEB_PORT),
  ...detectedIps.map(ip => 'https://' + ip + ':' + WEB_HTTPS_PORT)
];
const envOrigins = (process.env.ALLOWED_ORIGINS || '').split(',').map(v => v.trim()).filter(Boolean);
const allowedOrigins = new Set([...defaultOrigins, ...envOrigins]);
console.log('[Network] Local LAN CORS origins active:', Array.from(allowedOrigins).join(', '));
if (!process.env.JWT_SECRET) console.warn('[Security] Using a temporary development signing secret; all sessions expire when the server restarts.');

// Rate limiting map: ip -> { count, resetTime }
const rateLimits = new Map();
function checkRateLimit(ip, limit = 60, windowMs = 60000) {
  const now = Date.now();
  const record = rateLimits.get(ip) || { count: 0, resetTime: now + windowMs };
  if (now > record.resetTime) {
    record.count = 1;
    record.resetTime = now + windowMs;
  } else {
    record.count++;
  }
  rateLimits.set(ip, record);
  if (rateLimits.size > 10000) {
    for (const [key, value] of rateLimits) {
      if (now > value.resetTime) rateLimits.delete(key);
    }
  }
  return record.count <= limit;
}

// Active WebSocket connections:
// agentSockets: deviceId -> WebSocket
// clientSockets: userId -> Set<WebSocket>
const agentSockets = new Map();
const clientSockets = new Map();

// HTTP Request parsing helper
function parseBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    let settled = false;
    req.on('data', chunk => {
      if (settled) return;
      data += chunk.toString('utf8');
      if (Buffer.byteLength(data, 'utf8') > 1024 * 1024) {
        settled = true;
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        req.resume();
      }
    });
    req.on('end', () => {
      if (settled) return;
      try {
        const value = data ? JSON.parse(data) : {};
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('JSON body must be an object');
        settled = true;
        resolve(value);
      } catch {
        settled = true;
        reject(Object.assign(new Error('Invalid JSON body'), { statusCode: 400 }));
      }
    });
    req.on('error', err => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY'
  });
  res.end(JSON.stringify(data));
}

function issueUserSession(user, lifetimeMs) {
  const sessionId = generateSecureToken(16);
  const expiresAt = Date.now() + lifetimeMs;
  const token = signPayload({
    userId: user.id,
    email: user.email,
    jti: sessionId,
    tokenVersion: user.tokenVersion || 0,
    exp: expiresAt
  }, JWT_SECRET);
  store.createSession({
    id: sessionId,
    userId: user.id,
    tokenHash: hashOpaqueToken(token),
    expiresAt
  });
  return token;
}

function authenticateUser(req) {
  const authHeader = req.headers['authorization'];
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const decoded = verifySignedPayload(token, JWT_SECRET);
  if (!decoded || !decoded.userId || !decoded.jti) return null;
  const user = store.findUserById(decoded.userId);
  if (!user || decoded.tokenVersion !== (user.tokenVersion || 0)) return null;
  const session = store.findActiveSession(decoded.jti, user.id);
  if (!session) return null;
  return { ...user, sessionId: decoded.jti };
}

// Core Request Handler shared by both HTTP and HTTPS
async function handleHttpRequest(req, res) {
  // Enforce HTTPS for future browser connections to this host.
  if (req.socket.encrypted) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  }
  const clientIp = req.socket.remoteAddress || '127.0.0.1';
  const origin = req.headers['origin'];
  if (req.method === 'OPTIONS') {
    if (origin && !allowedOrigins.has(origin)) {
      return sendJson(res, 403, { error: 'Origin not allowed' });
    }
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-agent-token');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
    res.writeHead(204);
    return res.end();
  }

  // Rate limiting per IP (20 requests per minute for sensitive endpoints, 120 overall)
  const isAuthEndpoint = req.url && req.url.includes('/api/auth');
  const rateLimitMax = isAuthEndpoint ? 20 : 120;
  if (!checkRateLimit(clientIp + (isAuthEndpoint ? ':auth' : ''), rateLimitMax, 60000)) {
    return sendJson(res, 429, { error: 'Too many requests. Please slow down.' });
  }

  if (origin && allowedOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-agent-token');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }

  const parsedUrl = url.parse(req.url, true);
  const pathname = parsedUrl.pathname;

  try {
    // 1. Health check
    if (pathname === '/api/health' && req.method === 'GET') {
      return sendJson(res, 200, {
        status: 'UP',
        timestamp: Date.now(),
        tlsActive: Boolean(req.socket.encrypted),
        version: '1.0.0'
      });
    }

    // 2. Authentication: Registration
    if (pathname === '/api/auth/register' && req.method === 'POST') {
      const body = await parseBody(req);
      const { email, password } = body;
      const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) || normalizedEmail.length > 254 || typeof password !== 'string' || password.length < 12 || password.length > 128) {
        return sendJson(res, 400, { error: 'A valid email and a 12-128 character password are required' });
      }
      if (store.findUserByEmail(normalizedEmail)) {
        return sendJson(res, 409, { error: 'An account with this email already exists' });
      }

      const { hash, salt, algorithm } = await hashPassword(password);
      const newUser = {
        id: 'user_' + generateSecureToken(16),
        email: normalizedEmail,
        passwordHash: hash,
        passwordAlgorithm: algorithm,
        salt,
        tokenVersion: 0,
        createdAt: Date.now()
      };
      store.addUser(newUser);

      const token = issueUserSession(newUser, 15 * 60 * 1000);
      return sendJson(res, 201, {
        message: 'Account created successfully',
        token,
        user: { id: newUser.id, email: newUser.email }
      });
    }

    // 3. Authentication: Login
    if (pathname === '/api/auth/login' && req.method === 'POST') {
      const body = await parseBody(req);
      const { email, password } = body;
      const rememberMe = body.rememberMe === true;
      const user = store.findUserByEmail(typeof email === 'string' ? email.trim().toLowerCase() : '');
      if (!user) {
        return sendJson(res, 401, { error: 'Invalid credentials' });
      }

      const isValid = await verifyPassword(password, user.passwordHash, user.salt, user.passwordAlgorithm || 'pbkdf2-sha512'); // gitleaks:allow -- public password-hash algorithm identifier, not a credential
      if (!isValid) {
        return sendJson(res, 401, { error: 'Invalid credentials' });
      }

      const sessionLifetimeMs = rememberMe ? 30 * 24 * 60 * 60 * 1000 : 15 * 60 * 1000;
      const token = issueUserSession(user, sessionLifetimeMs);
      return sendJson(res, 200, {
        message: 'Authentication successful',
        token,
        user: { id: user.id, email: user.email }
      });
    }

    // Revoke current session (or all sessions when requested) and disconnect matching sockets.
    if (pathname === '/api/auth/logout' && req.method === 'POST') {
      const user = authenticateUser(req);
      if (!user) return sendJson(res, 401, { error: 'Invalid or expired credentials' });
      let revokeAll = false;
      try {
        const body = await parseBody(req);
        revokeAll = body?.allSessions === true;
      } catch {}

      if (revokeAll) {
        store.revokeUserTokens(user.id);
      } else {
        store.revokeSession(user.sessionId);
      }

      const userClients = clientSockets.get(user.id);
      if (userClients) {
        for (const client of [...userClients]) {
          if (revokeAll || client.sessionId === user.sessionId) {
            if (client.readyState === WebSocket.OPEN) client.close(1008, 'Session revoked');
            userClients.delete(client);
          }
        }
        if (userClients.size === 0) clientSockets.delete(user.id);
      }
      return sendJson(res, 200, {
        message: revokeAll ? 'Signed out and all active sessions revoked' : 'Signed out and current session revoked'
      });
    }

    // 4. Authentication: Forgot Password
    if (pathname === '/api/auth/forgot-password' && req.method === 'POST') {
      if (!isEmailConfigured()) return sendJson(res, 503, { error: 'Password recovery email delivery is not configured on this server' });
      const body = await parseBody(req);
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const user = store.findUserByEmail(email);

      // Non-enumerating response
      if (!user) {
        return sendJson(res, 200, {
          message: 'If the email is registered, password reset instructions have been dispatched.'
        });
      }

      const resetToken = generateSecureToken(24);
      const resetTokenHash = hashOpaqueToken(resetToken);
      store.createPasswordReset(email, resetTokenHash, Date.now() + 3600000);
      try {
        await sendPasswordResetEmail(email, resetToken);
      } catch (emailError) {
        // A failed delivery must not leave a usable reset token that was never emailed.
        store.markResetTokenUsed(resetTokenHash);
        throw emailError;
      }
      return sendJson(res, 200, { message: 'If the email is registered, password reset instructions have been dispatched.' });
    }

    // 5. Authentication: Reset Password
    if (pathname === '/api/auth/reset-password' && req.method === 'POST') {
      const body = await parseBody(req);
      const { token, newPassword } = body;
      if (typeof token !== 'string' || typeof newPassword !== 'string' || newPassword.length < 12 || newPassword.length > 128) {
        return sendJson(res, 400, { error: 'A valid reset token and a 12-128 character password are required' });
      }

      const record = store.findValidResetToken(hashOpaqueToken(token));
      if (!record) {
        return sendJson(res, 400, { error: 'Reset token is invalid or has expired' });
      }

      const affectedUser = store.findUserByEmail(record.email);
      const { hash, salt, algorithm } = await hashPassword(newPassword);
      store.updateUserPassword(record.email, hash, salt, algorithm);
      if (affectedUser) for (const client of clientSockets.get(affectedUser.id) || []) client.close(1008, 'Password changed; sign in again');
      store.markResetTokenUsed(hashOpaqueToken(token));

      return sendJson(res, 200, { message: 'Password updated successfully. You can now log in.' });
    }

    // Authenticated Endpoints
    const user = authenticateUser(req);
    if (!user) {
      return sendJson(res, 401, { error: 'Unauthorized: Valid Bearer token required' });
    }

    // 6. Device List
    if (pathname === '/api/devices' && req.method === 'GET') {
      const devices = store.getDevicesByUserId(user.id).map(d => ({
        id: d.id,
        name: d.name,
        status: agentSockets.has(d.id) ? 'ONLINE' : 'OFFLINE',
        lastSeen: d.lastSeen
      }));
      return sendJson(res, 200, { devices });
    }

    // 7. Device Pairing (Client verifies code from Windows Agent screen / QR code)
    if (pathname === '/api/devices/pair' && req.method === 'POST') {
      const body = await parseBody(req);
      const { pairingCode, name } = body;

      // Strict rate limiting: 5 attempts per minute per user account & per IP
      if (!checkRateLimit('pair_user:' + user.id, 5, 60000) || !checkRateLimit('pair_ip:' + clientIp, 5, 60000)) {
        return sendJson(res, 429, { error: 'Too many pairing attempts. Please wait a minute and try again.' });
      }

      if (typeof pairingCode !== 'string' || !/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/.test(pairingCode.toUpperCase())) {
        return sendJson(res, 400, { error: 'Pairing code required (8 characters)' });
      }

      const normalizedCode = pairingCode.toUpperCase();
      const codeBuffer = Buffer.from(normalizedCode);
      const now = Date.now();

      // Find device with timing-safe comparison on code to prevent side-channel timing leaks
      let matchedDevice = null;
      for (const d of store.data.devices) {
        if (!d.pairingCode) continue;
        const dBuf = Buffer.from(d.pairingCode);
        if (dBuf.length === codeBuffer.length && crypto.timingSafeEqual(dBuf, codeBuffer)) {
          matchedDevice = d;
          break;
        }
      }

      if (!matchedDevice) {
        return sendJson(res, 404, { error: 'Invalid pairing code' });
      }

      // Check if device is already claimed by an account
      if (matchedDevice.userId) {
        return sendJson(res, 409, { error: 'This device is already paired and claimed by an account. Revoke it on the PC first to pair anew.' });
      }

      // Check code expiration explicitly
      if (!matchedDevice.pairingExpiresAt || matchedDevice.pairingExpiresAt <= now) {
        return sendJson(res, 410, { error: 'Pairing code has expired. Generate a new code on your PC.' });
      }

      // Successful Single-Use Claim: Associate with this authenticated user and invalidate pairing code immediately
      matchedDevice.userId = user.id;
      matchedDevice.pairingCode = null;
      matchedDevice.pairingExpiresAt = 0;
      if (typeof name === 'string' && name.trim()) matchedDevice.name = name.trim().slice(0, 80);
      store.upsertDevice(matchedDevice);

      // Notify the connected agent of successful pairing
      const agentWs = agentSockets.get(matchedDevice.id);
      if (agentWs?.readyState === WebSocket.OPEN) {
        agentWs.send(JSON.stringify(createEnvelope(MessageTypes.AGENT_REGISTER_ACK, {
          deviceId: matchedDevice.id,
          pairingCode: null,
          pairingExpiresAt: 0,
          status: 'PAIRED_SUCCESSFULLY',
          pairedUserId: user.id,
          pairedUserEmail: user.email,
          certFingerprint: activeCertFingerprint
        })));
      }

      return sendJson(res, 200, {
        message: 'Device paired successfully',
        device: {
          id: matchedDevice.id,
          name: matchedDevice.name,
          status: agentSockets.has(matchedDevice.id) ? 'ONLINE' : 'OFFLINE'
        }
      });
    }

    // 8. Device Revocation
    if (pathname.startsWith('/api/devices/') && req.method === 'DELETE') {
      const deviceId = pathname.split('/')[3];
      const device = store.findDeviceById(deviceId);
      if (!device || device.userId !== user.id) {
        return sendJson(res, 404, { error: 'Device not found or not owned by your account' });
      }

      // Disassociate user, clear credentials, and force fresh pairing state
      device.userId = null;
      device.pairingCode = generatePairingCode();
      device.pairingExpiresAt = Date.now() + 5 * 60 * 1000;
      store.upsertDevice(device);

      // Disconnect active socket if any
      const ws = agentSockets.get(deviceId);
      if (ws) {
        ws.send(JSON.stringify(createEnvelope(MessageTypes.AGENT_REGISTER_ACK, {
          deviceId: device.id,
          pairingCode: device.pairingCode,
          pairingExpiresAt: device.pairingExpiresAt,
          status: 'REVOKED',
          certFingerprint: activeCertFingerprint
        })));
        ws.close(1008, 'Device revoked by user');
        agentSockets.delete(deviceId);
      }

      return sendJson(res, 200, { message: 'Device revoked and unpaired successfully' });
    }

    // Fallthrough 404
    return sendJson(res, 404, { error: 'Endpoint not found' });
  } catch (err) {
    console.error('Server request failed:', err?.message || 'Unknown error');
    return sendJson(res, err.statusCode || 500, { error: err.statusCode ? err.message : 'Internal server error' });
  }
}

// Attach WebSocket relay logic to a WebSocketServer instance
function setupWebSocketServer(wssInstance) {
  wssInstance.on('connection', (ws, req) => {
    const parsedUrl = url.parse(req.url, true);
    const role = parsedUrl.query.role; // 'agent' | 'client'
    const deviceId = parsedUrl.query.deviceId;
    let authTimer = null;
    let messageWindowStart = Date.now();
    let messageCount = 0;
    if (role === 'agent' && (typeof deviceId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(deviceId))) {
      ws.close(1008, 'Invalid agent device ID');
      return;
    }
    if (role === 'client') {
      authTimer = setTimeout(() => { if (ws.readyState === WebSocket.OPEN) ws.close(1008, 'Client authentication timeout'); }, 10000);
      authTimer.unref?.();
    }

    let boundUser = null;
    let boundDeviceId = null;

    if (role === 'agent') {
      const presentedToken = req.headers['x-agent-token'];
      let device = store.findDeviceByToken(presentedToken);
      let issuedToken = null;
      if (!device) {
        const expected = Buffer.from(AGENT_BOOTSTRAP_SECRET);
        const actual = Buffer.from(String(presentedToken || ''));
        const bootstrapValid = expected.length >= 32 && actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
        if (!bootstrapValid || !deviceId || store.findDeviceById(deviceId)) {
          ws.close(1008, 'Agent authentication failed; bootstrap enrollment is not permitted');
          return;
        }
        issuedToken = generateSecureToken(32);
        device = {
          id: deviceId,
          userId: null,
          name: String(parsedUrl.query.name || 'Windows PC').slice(0, 80),
          pairingCode: generatePairingCode(),
          pairingExpiresAt: Date.now() + 5 * 60 * 1000,
          tokenHash: hashOpaqueToken(issuedToken),
          lastSeen: Date.now()
        };
        store.upsertDevice(device);
      }
      if (device.id !== deviceId) {
        ws.close(1008, 'Agent credential does not match this device');
        return;
      }
      device.lastSeen = Date.now();
      store.upsertDevice(device);
      boundDeviceId = device.id;
      agentSockets.set(boundDeviceId, ws);
      console.log(`[Relay] Authenticated agent connected: ${boundDeviceId}`);
      ws.send(JSON.stringify(createEnvelope(MessageTypes.AGENT_REGISTER_ACK, {
        deviceId: device.id,
        pairingCode: device.pairingCode,
        deviceToken: issuedToken,
        pairingExpiresAt: device.pairingExpiresAt,
        pairedUserId: device.userId || null,
        certFingerprint: activeCertFingerprint,
        status: 'REGISTERED'
      })));

    } else if (role === 'client') {
      boundUser = null;
    } else {
      ws.close(1008, 'Missing or invalid role parameter');
      return;
    }

    let expiryTimer = null;
    function scheduleSessionExpiry(expEpochMs) {
      if (expiryTimer) { clearTimeout(expiryTimer); expiryTimer = null; }
      const remainingMs = expEpochMs - Date.now();
      if (remainingMs <= 0) {
        if (ws.readyState === WebSocket.OPEN) ws.close(1008, 'Session expired');
        return;
      }
      // Cap each timer chunk below Node's 32-bit signed setTimeout limit (~24.8 days)
      const chunkMs = Math.min(remainingMs, 2147483647);
      expiryTimer = setTimeout(() => scheduleSessionExpiry(expEpochMs), chunkMs);
      expiryTimer.unref?.();
    }

    ws.on('message', raw => {
      const now = Date.now();
      if (now - messageWindowStart >= 60000) { messageWindowStart = now; messageCount = 0; }
      messageCount += 1;
      if (messageCount > 6000) { ws.close(1008, 'WebSocket message rate limit exceeded'); return; }
      try {
        const envelope = JSON.parse(raw.toString());
        const validation = validateEnvelope(envelope);
        if (!validation.valid) {
          return ws.send(JSON.stringify(createEnvelope(MessageTypes.PROTOCOL_ERROR, { error: validation.error })));
        }

        if (role === 'client' && !boundUser) {
          if (envelope.type !== 'CLIENT_AUTH' || typeof envelope.payload?.token !== 'string') {
            ws.close(1008, 'Client authentication required');
            return;
          }
          const decoded = verifySignedPayload(envelope.payload.token, JWT_SECRET);
          const account = decoded?.userId ? store.findUserById(decoded.userId) : null;
          const activeSession = decoded?.jti && account ? store.findActiveSession(decoded.jti, account.id) : null;
          if (!decoded || !account || !activeSession || decoded.tokenVersion !== (account.tokenVersion || 0)) {
            ws.close(1008, 'Invalid or expired client credentials');
            return;
          }
          boundUser = decoded;
          ws.authenticatedUserId = decoded.userId;
          ws.sessionId = decoded.jti;
          if (authTimer) { clearTimeout(authTimer); authTimer = null; }
      if (expiryTimer) { clearTimeout(expiryTimer); expiryTimer = null; }
          scheduleSessionExpiry(decoded.exp);
          if (!clientSockets.has(boundUser.userId)) clientSockets.set(boundUser.userId, new Set());
          clientSockets.get(boundUser.userId).add(ws);
          ws.send(JSON.stringify(createEnvelope('CLIENT_AUTH_OK', { userId: boundUser.userId })));
          return;
        }

        if (role === 'agent') {
          const device = store.findDeviceById(boundDeviceId);
          if (device && device.userId) {
            const userClients = clientSockets.get(device.userId);
            if (userClients) {
              for (const clientWs of userClients) {
                if (clientWs.readyState === WebSocket.OPEN) {
                  clientWs.send(JSON.stringify({ ...envelope, fromDevice: boundDeviceId }));
                }
              }
            }
          }
        } else if (role === 'client') {
          const targetDeviceId = envelope.targetDeviceId || parsedUrl.query.targetDevice;
          if (!targetDeviceId) {
            return ws.send(JSON.stringify(createEnvelope(MessageTypes.PROTOCOL_ERROR, { error: 'Target device ID is required' }, envelope.id)));
          }

          const device = store.findDeviceById(targetDeviceId);
          if (!device || device.userId !== boundUser.userId) {
            return ws.send(JSON.stringify(createEnvelope(MessageTypes.PROTOCOL_ERROR, { error: 'Target device not paired or authorized' }, envelope.id)));
          }

          const targetAgentWs = agentSockets.get(targetDeviceId);
          if (!targetAgentWs || targetAgentWs.readyState !== WebSocket.OPEN) {
            return ws.send(JSON.stringify(createEnvelope(MessageTypes.PROTOCOL_ERROR, { error: 'Target PC is currently offline' }, envelope.id)));
          }

          targetAgentWs.send(JSON.stringify({ ...envelope, senderUser: boundUser.userId }));
        }
      } catch (e) {
        ws.send(JSON.stringify(createEnvelope(MessageTypes.PROTOCOL_ERROR, { error: 'Malformed payload: ' + e.message })));
      }
    });

    ws.on('close', () => {
      if (authTimer) { clearTimeout(authTimer); authTimer = null; }
      if (expiryTimer) { clearTimeout(expiryTimer); expiryTimer = null; }
      if (role === 'agent' && boundDeviceId) {
        if (agentSockets.get(boundDeviceId) === ws) agentSockets.delete(boundDeviceId);
        console.log(`[Relay] Agent disconnected: ${boundDeviceId}`);
      } else if (role === 'client' && boundUser) {
        const userClients = clientSockets.get(boundUser.userId);
        if (userClients) {
          userClients.delete(ws);
          if (userClients.size === 0) {
            clientSockets.delete(boundUser.userId);
          }
        }
        console.log(`[Relay] Client disconnected: ${boundUser.userId}`);
      }
    });
  });
}

// Dual HTTP + HTTPS Servers for full backward compatibility & secure local TLS
const httpServer = http.createServer(handleHttpRequest);
const httpWss = new WebSocketServer({
  server: httpServer,
  maxPayload: 6 * 1024 * 1024,
  perMessageDeflate: false,
  verifyClient: (info, done) => {
    const orig = info.origin;
    done(!orig || allowedOrigins.has(orig), 403, 'Origin not allowed');
  }
});
setupWebSocketServer(httpWss);

let httpsServer = null;
let httpsWss = null;
let discoveryService = null;

// Rotate expired, unused pairing codes so the PC console never displays a permanently dead code.
const pairingRefreshTimer = setInterval(() => {
  const now = Date.now();
  for (const device of store.data.devices) {
    if (!device.userId && (!device.pairingExpiresAt || device.pairingExpiresAt <= now)) {
      device.pairingCode = generatePairingCode();
      device.pairingExpiresAt = now + 5 * 60 * 1000;
      store.upsertDevice(device);
      const agent = agentSockets.get(device.id);
      if (agent?.readyState === WebSocket.OPEN) {
        agent.send(JSON.stringify(createEnvelope(MessageTypes.AGENT_REGISTER_ACK, {
          deviceId: device.id,
          pairingCode: device.pairingCode,
          pairingExpiresAt: device.pairingExpiresAt,
          certFingerprint: activeCertFingerprint,
          status: 'PAIRING_CODE_REFRESHED'
        })));
      }
    }
  }
}, 15000);
pairingRefreshTimer.unref();

export async function startServer() {
  // Initialize TLS certificate
  const certInfo = await getOrCreateTlsCertificate(certDir, os.hostname());
  activeCertFingerprint = certInfo.fingerprintHex;

  httpsServer = https.createServer({
    key: certInfo.key,
    cert: certInfo.cert
  }, handleHttpRequest);

  httpsWss = new WebSocketServer({
    server: httpsServer,
    maxPayload: 6 * 1024 * 1024,
    perMessageDeflate: false,
    verifyClient: (info, done) => {
      const orig = info.origin;
      done(!orig || allowedOrigins.has(orig), 403, 'Origin not allowed');
    }
  });
  setupWebSocketServer(httpsWss);

  // Start HTTP server on PORT (default 4000)
  const allowInsecureHttp = process.env.NODE_ENV !== 'production' || process.env.ALLOW_INSECURE_HTTP === 'true';
  if (allowInsecureHttp) {
    // The plaintext relay is only for the local Windows Agent during development.
    // Never expose it to the LAN; Android and browser clients use the HTTPS/WSS listener.
    httpServer.listen(PORT, '127.0.0.1', () => {
      console.log(`[Your-PC Server] Development HTTP/WS Relay active at http://127.0.0.1:${PORT} (loopback only)`);
    });
  } else {
    console.log('[Security] HTTP/WS relay disabled in production; use HTTPS/WSS only.');
  }

  // Start HTTPS/WSS server on PORT+443 (e.g. 4443)
  const SECURE_PORT = PORT + 443;
  httpsServer.listen(SECURE_PORT, HOST, () => {
    console.log(`[Your-PC Server] HTTPS/WSS Secure Relay active at https://${HOST}:${SECURE_PORT}`);
  });

  // Start UDP Discovery Service announcing PC & Cert Fingerprint
  discoveryService = startDiscoveryResponder({
    pcName: os.hostname(),
    httpsPort: SECURE_PORT,
    webPort: WEB_HTTPS_PORT,
    certFingerprint: certInfo.fingerprintHex,
    protocolVersion: '1.0',
    // A PC is advertised as ready only while its authenticated Windows Agent
    // has an active relay WebSocket. The discovery packet contains no secrets.
    isReady: () => [...agentSockets.values()].some((agent) => agent?.readyState === WebSocket.OPEN)
  });
}

// Auto-start if run directly
if (process.argv[1] && process.argv[1].endsWith('index.js')) {
  startServer();
}

export { httpServer as server, httpsServer, store };
