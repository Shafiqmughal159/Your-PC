# Architecture Documentation — Your PC

## Overview
**Your PC** is a cross-platform, multi-user remote PC control and monitoring platform. It provides authenticated telemetry streaming, native Windows input simulation, multi-user isolated workspace file operations, process management, remote terminal execution, and comprehensive diagnostics.

---

## High-Level Topology

```
                  +--------------------------------+
                  |   Your PC Web / Mobile Client  |
                  |  (Browser or Native Android)   |
                  +---------------+----------------+
                                  |
                                  | HTTPS / WSS
                                  v
                  +--------------------------------+
                  |    Your PC Local Relay Server  |
                  | (Node.js + SQLite Store + WSS) |
                  +---------------+----------------+
                                  |
                                  | Outbound Persistent WSS
                                  v
                  +--------------------------------+
                  |     Your PC Windows Agent      |
                  |  (User32, CimInstance, Shell)  |
                  +--------------------------------+
```

---

## Core Security & Isolation Models

1. **Multi-User Workspace Isolation:**
   - Every user account receives a dedicated directory rooted under `.yourpc/workspaces/<userId>`.
   - Paths submitted by any user (`Ahmed`, `Bilal`, `Sarah`) are verified against `sanitizeUserPath()`.
   - Cross-account file access, symlink traversal, and attempts to break out using `..` or access `C:\Windows` are rejected with security exceptions.

2. **Secure Device Pairing:**
   - Agents register with the relay using device tokens.
   - Pairing codes are 8-character single-use tokens expiring in 5 minutes.
   - Revocation instantly disconnects and invalidates paired device credentials in SQLite.

3. **Input & Command Governance:**
   - Restricted shell runner categorizes commands into `LOW`, `HIGH`, and `PROHIBITED`.
   - Destructive operations (`format`, `diskpart`, `rmdir /s /q`) are hard-blocked.
   - Power actions require explicit client confirmation.
