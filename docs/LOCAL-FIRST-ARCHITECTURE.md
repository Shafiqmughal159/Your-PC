# Local-First Architecture & Offline Operation — Your PC

## Overview
**Your PC** operates as a **Local-Network-First (LAN-first)** remote management platform. Both the Android application and the web dashboard are engineered to discover, pair, monitor, and control your Windows PC directly over your local Wi-Fi or wired Ethernet network **without requiring an active Internet connection, Cloudflare tunnel, public DNS, or cloud relay**.

Future Internet / Worldwide cloud infrastructure code is preserved but remains dormant and optional.

---

## 1. Local LAN Architecture Topology

```
+---------------------------------------------------------------------------------+
|                              HOME / OFFICE WI-FI (LAN)                          |
|                                                                                 |
|   +--------------------------+                 +----------------------------+   |
|   |    Android Client App    |                 |      Windows 10/11 Host    |   |
|   |      (Mobile Device)      |                 |      (<YOUR_PC_LAN_IP>)    |   |
|   |                          |                 |                            |   |
|   |  - Manual & Auto LAN IP  |  HTTPS / WSS    |  - Relay Server (:4443)    |   |
|   |  - One-tap Reconnect     | <-------------> |  - HTTPS Dashboard (:3301)|   |
|   |  - Zero-Internet Auth    |                 |  - Windows Agent (User32)  |   |
|   |  - Direct WebSocket      |                 |  - SQLite Store (WAL)      |   |
|   +--------------------------+                 +----------------------------+   |
+---------------------------------------------------------------------------------+
```

---

## 2. Core Local-Network-First Principles

1. **Zero Internet Dependency:**
   - Account registration and login verify passwords locally using secure `scrypt` key derivation against the on-device SQLite database.
   - Device pairing generates cryptographically random single-use 8-character codes expiring in 5 minutes entirely on the local PC.
   - Telemetry (CPU cores, RAM, drive usage, power state) and input simulation (`user32.dll`) stream over direct local WebSockets.

2. **Automatic LAN IP Detection & Dynamic CORS:**
   - The relay server (`apps/server/src/index.js`) and web dashboard server (`apps/web/server.js`) query active network interfaces (`os.networkInterfaces()`) at startup.
   - Automatically permits validated local IPv4 origins in CORS and Content Security Policy (`connect-src`) headers without requiring a fixed device-specific address.

3. **Android Client LAN Controls:**
   - **`↻ Reconnect` Button:** One-tap button in the app bar to quickly re-establish connection after Wi-Fi toggles or network drops.
   - **`PC Server` Dialog:** Supports direct LAN IPs (e.g. `<YOUR_PC_LAN_IP>`). Validates private IP ranges (`10.x.x.x`, `172.16-31.x.x`, `192.168.x.x`) and automatically configures webview and WebSocket endpoints.
   - **Offline Feedback:** Clear diagnostic messages when the device is unreachable or Wi-Fi is toggled.

4. **Multi-User & Sandbox Security:**
   - Multi-user isolation is enforced locally: One account cannot access another account's private directory rooted at `.yourpc/workspaces/<userId>`.
   - File traversal (`../`), null-byte injections, and Windows system directory queries (`C:\Windows`) are rejected locally.
   - Destructive terminal commands (`format`, `rmdir /s /q`) are blocked; high-risk commands require client-side confirmation.

5. **Preservation of Future Internet Transport:**
   - The code for cloud relays, public HTTPS/WSS reverse proxies, and optional Resend password recovery emails remains intact in `apps/server/src/mailer.js` and `DEPLOYMENT.md`.
   - In production with a public domain, setting `NODE_ENV=production` and `RESEND_API_KEY` activates the cloud features without modifying local-control logic.
