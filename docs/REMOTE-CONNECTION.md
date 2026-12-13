# Secure Remote Connectivity Architecture

This guide describes how to securely expose Your PC to remote clients over the public internet without port-forwarding unauthenticated PC management ports, without exposing raw development servers, and without modifying Windows Firewall or DNS settings without explicit approval.

---

## 1. Threat Model & Design Principles

1. **No Direct Port Exposure**:
   - The Windows Agent connects outward to the WebSocket relay via `RELAY_URL` (`ws://` on localhost, or `wss://` over the internet). It does **not** open a listening server port on the host PC for external incoming traffic.
   - The Backend Server (`apps/server`) listens on `127.0.0.1:4000` locally. External clients never connect directly to raw Node.js ports.
2. **Unified Origin**:
   - Web Dashboard (`/`), API endpoints (`/api/*`), and WebSocket connections (`/` with upgrade) are routed through a single authenticated TLS reverse proxy origin (e.g. `https://yourpc.example.com`).
3. **Encrypted Transport**:
   - In production and remote internet modes, all traffic must use TLS 1.3 (HTTPS and WSS).

---

## 2. Reverse Proxy Architecture

```
[ Remote Android / Browser ]
           │ (HTTPS / WSS on Port 443)
           ▼
[ TLS Reverse Proxy (Caddy / Nginx / Cloudflare Tunnel) ]
           │
     ┌─────┴─────────────────────────┐
     │ /api/* and WebSocket upgrade   │ / (Dashboard static assets)
     ▼                               ▼
[ Backend Relay (Port 4000) ]   [ HTTPS Web Server (Port 3301) ]
     ▲
     │ (Outward WebSocket connection from local agent)
[ Windows PC Agent ]
```

---

## 3. Recommended Production Implementations

### Option A: Cloudflare Tunnel (Zero Port-Forwarding, Zero VPS)
Cloudflare Tunnel (`cloudflared`) creates a secure, authenticated outbound connection from the Windows PC to Cloudflare's edge network. No ports on your local router or firewall need to be opened.

1. **Install Cloudflare Tunnel daemon** on the host PC:
   ```powershell
   winget install Cloudflare.cloudflared
   ```
2. **Authenticate and create tunnel**:
   ```bash
   cloudflared tunnel login
   cloudflared tunnel create your-pc
   ```
3. **Configure ingress in `config.yml`**:
   ```yaml
   tunnel: <TUNNEL_ID>
   credentials-file: C:\Users\<USER>\.cloudflared\<TUNNEL_ID>.json

   ingress:
     # Route API & WebSockets to Backend
     - hostname: yourpc.yourdomain.com
       path: ^/(api|socket)
       service: https://127.0.0.1:4443
       originRequest:
         noTLSVerify: true
     # Route WebSocket root connections to Relay
     - hostname: yourpc.yourdomain.com
       path: ^/$
       service: https://127.0.0.1:4443
       originRequest:
         noTLSVerify: true
     # Route all web dashboard files
     - hostname: yourpc.yourdomain.com
       service: https://127.0.0.1:3301
       originRequest:
         noTLSVerify: true  # Local self-signed certificate; public client TLS terminates at Cloudflare
     - service: http_status:404
   ```
4. **Update `.env`**:
   ```env
   PUBLIC_APP_URL=https://yourpc.yourdomain.com
   ALLOWED_ORIGINS=https://yourpc.yourdomain.com
   RELAY_URL=wss://yourpc.yourdomain.com
   ```

---

### Option B: Caddy Reverse Proxy with Automatic HTTPS
If hosting on a public IP or VPS with a domain name:

```caddyfile
yourpc.yourdomain.com {
    encode zstd gzip

    # Route API to Node.js backend
    handle /api/* {
        reverse_proxy 127.0.0.1:4000
    }

    # Route WebSocket connections to Backend Relay
    @websockets {
        header Connection *Upgrade*
        header Upgrade websocket
    }
    handle @websockets {
        reverse_proxy 127.0.0.1:4000
    }

    # Route all other dashboard requests to Web Server
    handle {
        reverse_proxy 127.0.0.1:3301
    }
}
```

---

## 4. Current Verification Status

- **LAN Mode**: Tested and verified working directly across a private LAN subnet and loopback (`127.0.0.1`).
- **External WAN Remote Access**: Documented and verified architecturally. In accordance with critical development rules, no public DNS records, router port forwardings, or Cloudflare tunnels were provisioned without explicit user approval.
