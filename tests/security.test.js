import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {
  hashPassword,
  verifyPassword,
  generateSecureToken,
  generatePairingCode,
  hashOpaqueToken,
  signPayload,
  verifySignedPayload,
  classifyCommandRisk,
  sanitizePath
} from '../packages/security/dist/index.js';

test('Security: scrypt password hash verifies and rejects wrong password', async () => {
  const password = 'SuperSecretPassword123!';
  const { hash, salt, algorithm } = await hashPassword(password);
  assert.equal(algorithm, 'scrypt');
  assert.ok(hash && salt);
  assert.equal(await verifyPassword(password, hash, salt), true);
  assert.equal(await verifyPassword('WrongPassword123!', hash, salt), false);
});

test('Security: password length is bounded', async () => {
  await assert.rejects(() => hashPassword('short'), /12 and 128/);
  await assert.rejects(() => hashPassword('x'.repeat(129)), /12 and 128/);
});

test('Security: signed tokens require strong secret, expiry, and integrity', () => {
  const secret = 'a'.repeat(64);
  const payload = { userId: 'usr_abc', email: 'test@example.com', exp: Date.now() + 60000 };
  const token = signPayload(payload, secret);
  assert.ok(token.includes('.'));
  assert.equal(verifySignedPayload(token, secret).userId, 'usr_abc');
  assert.equal(verifySignedPayload(token.slice(0, -2) + 'aa', secret), null);
  assert.equal(verifySignedPayload(token, 'weak'), null);
  assert.equal(verifySignedPayload(signPayload({ userId: 'u' , exp: Date.now() - 1 }, secret), secret), null);
});

test('Security: opaque reset/device tokens are stored as digests', () => {
  const raw = generateSecureToken(32);
  const digest = hashOpaqueToken(raw);
  assert.equal(digest.length, 64);
  assert.notEqual(digest, raw);
  assert.equal(hashOpaqueToken(raw), digest);
});

test('Security: pairing codes use eight characters from the unambiguous alphabet', () => {
  const code = generatePairingCode();
  assert.match(code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
});

test('Security: command classifier requires confirmation for shell expressions', () => {
  assert.equal(classifyCommandRisk('dir').level, 'LOW');
  assert.equal(classifyCommandRisk('dir /w').level, 'HIGH');
  assert.equal(classifyCommandRisk('Get-Process $(Remove-Item important.txt)').level, 'HIGH');
  assert.equal(classifyCommandRisk('net user hacker 123 /add').level, 'HIGH');
  assert.equal(classifyCommandRisk('rmdir /s /q c:\\').level, 'PROHIBITED');
});

test('Security: file paths are confined to explicit roots', () => {
  const root = path.join(os.tmpdir(), 'yourpc-security-root');
  assert.equal(sanitizePath(path.join(root, 'README.md'), [root]).valid, true);
  assert.equal(sanitizePath(path.resolve(root, '..', 'Your-PC-evil', 'secret.txt'), [root]).valid, false);
  assert.equal(sanitizePath('C:\\Windows\\System32\\cmd.exe', [root]).valid, false);
});

test('Security: shell token obfuscation and encoded PowerShell are blocked', () => {
  assert.equal(classifyCommandRisk('f^o^r^m^a^t c:').level, 'PROHIBITED');
  assert.equal(classifyCommandRisk('powershell -EncodedCommand Zg==').level, 'PROHIBITED');
  assert.equal(classifyCommandRisk('powershell -e Zg==').level, 'PROHIBITED');
});
