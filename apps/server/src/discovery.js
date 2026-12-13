import dgram from 'node:dgram';
import os from 'node:os';

export const DISCOVERY_PORT = Number(process.env.YOURPC_DISCOVERY_PORT || 4011);
export const DISCOVERY_MAGIC = 'YOURPC_DISCOVERY_v1';
export const DISCOVERY_RESPONSE_MAGIC = 'YOURPC_ANNOUNCE_v1';

export function getLocalIpv4Addresses() {
  const ips = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    if (!list) continue;
    for (const iface of list) {
      if (!iface.internal && iface.family === 'IPv4') {
        ips.push(iface.address);
      }
    }
  }
  return ips;
}

function ipv4ToNumber(value) {
  const parts = String(value || '').split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return parts.reduce((value, part) => ((value << 8) | part) >>> 0, 0);
}

// Prefer the PC address on the same subnet as the discovering phone. This
// avoids advertising a VPN/Tailscale adapter address to a Wi-Fi-only phone.
export function selectLocalIpv4Address(clientIp, interfaces = os.networkInterfaces()) {
  const client = ipv4ToNumber(String(clientIp || '').replace(/^::ffff:/, ''));
  if (client === null) return null;
  for (const list of Object.values(interfaces || {})) {
    if (!list) continue;
    for (const iface of list) {
      if (iface.internal || iface.family !== 'IPv4') continue;
      const address = ipv4ToNumber(iface.address);
      const mask = ipv4ToNumber(iface.netmask);
      if (address !== null && mask !== null && (address & mask) === (client & mask)) return iface.address;
    }
  }
  return null;
}

/**
 * Starts a UDP discovery responder on the server.
 * When an Android device broadcasts DISCOVERY_MAGIC, this server replies with
 * its PC name, LAN IP, HTTPS/WSS ports, protocol version, and TLS cert fingerprint.
 * It NEVER includes pairing codes, tokens, or credentials.
 */
export function startDiscoveryResponder({ pcName, httpsPort = 4443, webPort = 3301, certFingerprint = '', protocolVersion = '1.0', isReady = () => false, port = DISCOVERY_PORT }) {
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });

  socket.on('error', (err) => {
    console.error('[Discovery] UDP socket error:', err.message);
  });

  socket.on('message', (msg, rinfo) => {
    try {
      const text = msg.toString('utf8').trim();
      if (text.startsWith(DISCOVERY_MAGIC)) {
        const localIps = getLocalIpv4Addresses();
        const clientIp = String(rinfo.address || '').replace(/^::ffff:/, '');
        const primaryIp = selectLocalIpv4Address(clientIp) || localIps[0] || '127.0.0.1';
        const responsePayload = JSON.stringify({
          magic: DISCOVERY_RESPONSE_MAGIC,
          pcName: pcName || os.hostname(),
          host: primaryIp,
          allIps: localIps,
          httpsPort,
          webPort,
          certFingerprint,
          protocolVersion,
          ready: Boolean(isReady())
        });

        const replyBuf = Buffer.from(responsePayload, 'utf8');
        socket.send(replyBuf, 0, replyBuf.length, rinfo.port, rinfo.address, (err) => {
          if (err) {
            console.error('[Discovery] Failed to send reply to', rinfo.address, err.message);
          } else {
            console.log(`[Discovery] Replied to discovery query from ${rinfo.address}:${rinfo.port}`);
          }
        });
      }
    } catch (e) {
      console.error('[Discovery] Error handling query:', e.message);
    }
  });

  socket.bind(port, '0.0.0.0', () => {
    try {
      socket.setBroadcast(true);
      console.log(`[Discovery] UDP Local Discovery Responder active on port ${socket.address().port}`);
    } catch (e) {
      console.warn('[Discovery] Note on setBroadcast:', e.message);
    }
  });

  const ready = new Promise((resolve, reject) => {
    socket.once('listening', resolve);
    socket.once('error', reject);
  });

  return {
    ready,
    get port() { return socket.address()?.port ?? port; },
    close: () => {
      try { socket.close(); } catch {}
    }
  };
}
