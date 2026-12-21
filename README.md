# Your PC — Windows Agent + Android Controller

**Your PC** connects two companion applications: a Windows Agent installed on the computer you want to manage, and an Android app installed on your phone. The Windows Agent runs on the PC; the phone app pairs with it using the current eight-character code and connects over the same trusted Wi-Fi network. The phone can then use the PC's permitted controls, including status, input, applications and per-user file access. Your personal files remain on the PC; the GitHub repository contains the software source and release packages, not your private files.

**Current release scope:** local-network-first. The PC and phone must be on the same trusted private network. Public-internet relay and worldwide remote access are not enabled in this release.

## Current Components

- `apps/server`: Node.js HTTP API, offline account authentication, device pairing, and WebSocket relay with dynamic LAN IP detection.
- `apps/windows-agent`: Native Windows telemetry, mouse/keyboard simulation (`user32.dll`), Task Manager, and secure file operations.
- `apps/web`: Responsive dark-mode browser dashboard with mobile drawer and hardened Content Security Policy.
- `apps/android`: Native Android application (`com.yourpc.mobile`, Java 17, Gradle 9.4.1) with LAN discovery and quick reconnect controls.
- `packages/protocol`: Typed WebSocket message definitions and envelope validation.
- `packages/security`: Scrypt password hashing, token signing, command risk classification, and multi-user workspace path isolation.
- `scripts/installer`: Windows agent installation and removal scripts. Android APKs are generated locally from source and are not committed to the repository.

## Requirements

- Windows 10 or 11.
- Node.js 24.0 or later (the server uses the built-in `node:sqlite` module).
- npm.
- PowerShell available to the Windows agent.

## Local setup

1. Install dependencies from the repository root:

   ```powershell
   npm ci
   npm run build
   ```

2. Copy `.env.example` to `.env`. Generate independent 32-byte random values for `JWT_SECRET` and `AGENT_BOOTSTRAP_SECRET`. Do not reuse the same value.

   ```powershell
   $jwt = node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   $bootstrap = node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   $lines = Get-Content .env
   $lines = $lines | ForEach-Object {
     if ($_ -match '^JWT_SECRET=') { "JWT_SECRET=$jwt" }
     elseif ($_ -match '^AGENT_BOOTSTRAP_SECRET=') { "AGENT_BOOTSTRAP_SECRET=$bootstrap" }
     else { $_ }
   }
   Set-Content .env $lines -Encoding ascii
   Remove-Variable jwt,bootstrap
   ```

3. Set `ALLOWED_ORIGINS` to the exact browser origin(s) you will use, including the port. Set `PUBLIC_APP_URL` to the URL users should receive in password-reset email.

4. Start the services safely with `powershell -ExecutionPolicy Bypass -File .\scripts\start-all.ps1`. The launcher never kills unrelated processes and checks API/web health. Use `-NoAgent` to start only the server and dashboard.

   For manual development, start each component in a separate terminal:

   ```powershell
   npm run start:server
   npm run start:agent
   npm run start:web
   ```

5. Open `https://localhost:3301` on the PC. On Android, use the PC's LAN IP with `https://<LAN-IP>:3301`; approve the first TLS certificate prompt only after verifying the PC identity.

For a standalone Windows Agent installation, start the server once first so it creates `apps/server/certs/tls.crt`, then run `powershell -ExecutionPolicy Bypass -File .\scripts\installer\install.ps1` from an elevated PowerShell window. The installer configures the agent to use verified local WSS (`wss://127.0.0.1:4443`) and adds the local server certificate as an additional trust anchor; it does not disable TLS verification. Its Private-network firewall rules expose only HTTPS ports 3301 and 4443 plus UDP discovery 4011. The development HTTP/WS relay on port 4000 is bound to loopback only.

The Windows Agent opens a visible console window with the explicit instruction `ENTER THIS 8-CHARACTER CODE IN THE YOUR PC PHONE APP` and the current code. Enter that code in the phone app after sign-in. It expires after five minutes and is single-use. If the agent is already running but its console is hidden, rerun `powershell -ExecutionPolicy Bypass -File .\scripts\start-all.ps1 -RestartAgent`; this restarts only the detected Your PC agent process.

The first agent enrollment uses `AGENT_BOOTSTRAP_SECRET`. After enrollment, the agent receives a unique device credential and stores it under the current Windows user's LocalAppData folder. The server stores only a hash of that credential. Do not delete the credential file unless you intend to re-enroll the agent.

## Email password recovery

Password recovery uses the Resend API. Configure `RESEND_API_KEY`, `EMAIL_FROM`, and `PUBLIC_APP_URL`. The sender domain must be verified with the provider. Without these values, the API explicitly reports that email recovery is not configured; it does not simulate delivery or reveal reset tokens.

## Checks

```powershell
npm test
npm run build
```

The root `npm run build` builds the shared JavaScript packages. Run `npm run build:android` to invoke the Android Gradle `assembleDebug` task and produce `apps/android/app/build/outputs/apk/debug/app-debug.apk`. Physical-device verification must be repeated for each release; the phone was not connected during the 2026-12-02 maintenance run.

## Network and remote access

The local-network relay defaults to `ws://127.0.0.1:4000` for local agent development; the Android dashboard uses HTTPS on port 3301. HTTP compatibility remains on port 3300 for local desktop development. Plain WebSocket is accepted only for localhost/private-network development. A relay on the public internet must use `wss://` behind a correctly configured TLS reverse proxy. The API and web dashboard also need HTTPS/WSS routing and matching `ALLOWED_ORIGINS`.

No public relay host, TLS certificate, DNS record, VPS, or worldwide connection has been provisioned or verified by this repository. Do not expose port 4000 directly to the public internet.

## Security notes

See [SECURITY.md](SECURITY.md) for the threat model, deployment restrictions, and reporting instructions. Remote shell commands are powerful: the UI asks for confirmation before submitting them, and the agent applies risk classification. Never approve a command you do not understand.

## Signed Android release build

The Android release build requires a private signing keystore. Keep the keystore and its properties file outside the repository and restrict access to the Windows account that owns the release key. Never commit either file or place passwords in source control.

Set `YOURPC_SIGNING_PROPERTIES` to a private Java properties file containing `storeFile`, `storePassword`, `keyAlias`, and `keyPassword`, then run:

```powershell
.\scripts\build-android-release.ps1 -SigningPropertiesPath 'C:\secure-path\android-release-signing.properties'
```

The release task refuses to produce an unsigned APK when signing properties are missing. The debug build remains available through `npm run build:android`. Back up the release keystore and its password securely; losing either can prevent future updates from being signed with the same app identity.
