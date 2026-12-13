import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { getOrCreateTlsCertificate } from '../server/src/tls.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = await fs.realpath(path.resolve(here, 'src'));
const PORT = Number(process.env.WEB_PORT || 3300);
const HTTPS_PORT = Number(process.env.WEB_HTTPS_PORT || 3301);
const API_PORT = Number(process.env.YOURPC_PORT || 4000);
const SECURE_API_PORT = API_PORT + 443;
const HOST = process.env.WEB_HOST || '0.0.0.0';
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function getLocalIpv4Addresses() {
  const ips = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    if (!list) continue;
    for (const iface of list) {
      if (!iface.internal && iface.family === 'IPv4') ips.push(iface.address);
    }
  }
  return [...new Set(ips)];
}

const localIps = getLocalIpv4Addresses();
const connectSources = [
  "'self'",
  `http://localhost:${API_PORT}`,
  `http://127.0.0.1:${API_PORT}`,
  `ws://localhost:${API_PORT}`,
  `ws://127.0.0.1:${API_PORT}`,
  `https://localhost:${SECURE_API_PORT}`,
  `https://127.0.0.1:${SECURE_API_PORT}`,
  `wss://localhost:${SECURE_API_PORT}`,
  `wss://127.0.0.1:${SECURE_API_PORT}`,
  ...localIps.flatMap(ip => [
    `http://${ip}:${API_PORT}`,
    `ws://${ip}:${API_PORT}`,
    `https://${ip}:${SECURE_API_PORT}`,
    `wss://${ip}:${SECURE_API_PORT}`
  ])
].join(' ');

async function handleRequest(req, res) {
  if (!['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(405, { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' });
    return res.end();
  }
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.writeHead(400, { 'Cache-Control': 'no-store' });
    return res.end('Bad Request');
  }
  if (pathname === '/' || pathname === '') pathname = '/index.html';
  if (pathname.includes('\0') || pathname.includes('\\')) {
    res.writeHead(400, { 'Cache-Control': 'no-store' });
    return res.end('Bad Request');
  }
  const candidate = path.resolve(PUBLIC_DIR, '.' + pathname);
  const relative = path.relative(PUBLIC_DIR, candidate);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    res.writeHead(403, { 'Cache-Control': 'no-store' });
    return res.end('Forbidden');
  }
  try {
    const actual = await fs.realpath(candidate);
    const realRelative = path.relative(PUBLIC_DIR, actual);
    if (realRelative === '..' || realRelative.startsWith('..' + path.sep) || path.isAbsolute(realRelative)) {
      res.writeHead(403, { 'Cache-Control': 'no-store' });
      return res.end('Forbidden');
    }
    const stats = await fs.stat(actual);
    if (!stats.isFile()) {
      res.writeHead(404, { 'Cache-Control': 'no-store' });
      return res.end('Not Found');
    }
    const body = await fs.readFile(actual);
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[path.extname(actual).toLowerCase()] || 'application/octet-stream',
      'Content-Length': body.length,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src ${connectSources}; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch (error) {
    res.writeHead(error.code === 'ENOENT' || error.code === 'ENOTDIR' ? 404 : 500, {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store'
    });
    res.end(error.code === 'ENOENT' || error.code === 'ENOTDIR' ? 'Not Found' : 'Server Error');
  }
}

const server = http.createServer(handleRequest);
const certDir = path.resolve(process.env.YOURPC_CERT_DIR || path.resolve(here, '../server/certs'));
const certInfo = await getOrCreateTlsCertificate(certDir, os.hostname());
const secureServer = https.createServer({ key: certInfo.key, cert: certInfo.cert }, handleRequest);

const allowInsecureHttp = process.env.NODE_ENV !== 'production' || process.env.ALLOW_INSECURE_HTTP === 'true';
if (allowInsecureHttp) {
  server.listen(PORT, HOST, () => {
    console.log(`[Your PC Web Dashboard] HTTP compatibility endpoint on http://${HOST}:${PORT}`);
  });
} else {
  console.log('[Security] HTTP dashboard disabled in production; HTTPS only.');
}
secureServer.listen(HTTPS_PORT, HOST, () => {
  console.log(`[Your PC Web Dashboard] HTTPS endpoint on https://${HOST}:${HTTPS_PORT}`);
});
