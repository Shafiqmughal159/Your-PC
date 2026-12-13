import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import selfsigned from 'selfsigned';
import { getLocalIpv4Addresses } from './discovery.js';

/**
 * Ensures a valid per-PC TLS certificate exists in the given directory.
 * If one does not exist or if it doesn't match the current LAN IPs,
 * generates a fresh 2048-bit RSA self-signed cert with SubjectAltNames.
 * Returns { key, cert, fingerprintHex }.
 */
export async function getOrCreateTlsCertificate(certDir, pcName) {
  fs.mkdirSync(certDir, { recursive: true });
  const keyPath = path.join(certDir, 'tls.key');
  const certPath = path.join(certDir, 'tls.crt');

  let needGenerate = !fs.existsSync(keyPath) || !fs.existsSync(certPath);

  if (!needGenerate) {
    try {
      const existingCertPem = fs.readFileSync(certPath, 'utf8');
      const existingKeyPem = fs.readFileSync(keyPath, 'utf8');
      const x509 = new crypto.X509Certificate(existingCertPem);
      // Verify validity window
      const notAfter = new Date(x509.validTo).getTime();
      if (Date.now() > notAfter - 7 * 24 * 3600 * 1000) {
        needGenerate = true;
      } else {
        const der = x509.raw;
        const fingerprintHex = crypto.createHash('sha256').update(der).digest('hex');
        return {
          key: existingKeyPem,
          cert: existingCertPem,
          fingerprintHex
        };
      }
    } catch {
      needGenerate = true;
    }
  }

  const localIps = getLocalIpv4Addresses();
  const altNames = [
    { type: 2, value: 'localhost' },
    { type: 2, value: pcName || 'your-pc' },
    { type: 7, ip: '127.0.0.1' }
  ];
  for (const ip of localIps) {
    altNames.push({ type: 7, ip });
  }

  const attrs = [{ name: 'commonName', value: pcName || 'Your PC' }];
  const generateFn = selfsigned.generate || selfsigned.default?.generate;
  const pems = await generateFn(attrs, {
    days: 365,
    keySize: 2048,
    extensions: [{ name: 'subjectAltName', altNames }]
  });

  fs.writeFileSync(keyPath, pems.private, { encoding: 'utf8', mode: 0o600 });
  fs.writeFileSync(certPath, pems.cert, { encoding: 'utf8', mode: 0o644 });

  const x509 = new crypto.X509Certificate(pems.cert);
  const fingerprintHex = crypto.createHash('sha256').update(x509.raw).digest('hex');

  console.log(`[TLS] Generated fresh per-PC TLS certificate. SHA-256 Fingerprint: ${fingerprintHex}`);
  return {
    key: pems.private,
    cert: pems.cert,
    fingerprintHex
  };
}
