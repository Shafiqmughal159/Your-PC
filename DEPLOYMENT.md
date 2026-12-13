# Your PC — Deployment Guide

## Production Architecture Requirements

For worldwide remote access over the public Internet (outside of local Wi-Fi or ADB), the **Your PC** Cloud Relay requires a public endpoint with valid SSL/TLS certificates.

---

## 1. Hosting the Cloud Relay Server
- **Platform:** Any Linux VPS (Ubuntu 22.04 LTS / Debian 12), AWS EC2, or Cloudflare Workers/Tunnel.
- **Node.js:** Node 20.x LTS or higher.
- **Reverse Proxy:** Nginx or Caddy with automated HTTPS (Let's Encrypt).

### Sample Nginx Configuration
```nginx
server {
    server_name relay.yourpc.domain;

    location /api {
        proxy_pass http://127.0.0.1:4000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }

    location / {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "Upgrade";
        proxy_set_header Host $host;
    }
}
```

---

## 2. Cloudflare Zero Trust Tunnel (Recommended)
Cloudflare Tunnel can route the backend relay (4000/4443) and HTTPS dashboard (3301) without opening incoming router ports:

```cmd
cloudflared tunnel run yourpc-relay
```

Route hostname `relay.yourpc.domain` -> `http://localhost:4000`.

---

## 3. Environment Variables for Production
In production, define the following variables in `.env`:
```ini
PORT=4000
NODE_ENV=production
JWT_SECRET=your_minimum_32_byte_cryptographic_secret_here
YOURPC_STORAGE_ROOT=/var/lib/yourpc/workspaces
ALLOWED_ORIGINS=https://app.yourpc.domain,https://localhost:3301
RESEND_API_KEY=re_your_api_key_for_email_delivery
```
