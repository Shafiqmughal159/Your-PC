# Installation Guide — Your PC

## Prerequisites
- **Windows PC:** Windows 10 or Windows 11 (64-bit).
- **Node.js:** Node 24.0 or higher (required for the built-in `node:sqlite` module).
- **Android Phone:** Android 8.0+ (API 26+) for mobile client.

---

## 1. Windows Agent Installation
Use the automated installer located at `scripts/installer/install.ps1`:

```powershell
# In PowerShell:
& ".\scripts\installer\install.ps1" -Action install
```

This installs the agent into `$env:LOCALAPPDATA\Programs\Your PC` (or Program Files if elevated), creates default configurations, and registers the startup script `start-agent.bat`.

For a new PC, the installer must use the same `AGENT_BOOTSTRAP_SECRET` configured in the server `.env`. When installing from a different machine, pass `-BootstrapSecret` with that value through a secure channel; never create a different agent-only secret.

To start the agent:
```cmd
cd "%LOCALAPPDATA%\Programs\Your PC"
start-agent.bat
```

To uninstall:
```powershell
& ".\scripts\installer\install.ps1" -Action uninstall
```

---

## 2. Android Application Installation
1. For local development, build the debug APK with `npm run build:android`; it is debug-signed and must not be distributed as a public release. The APK is at `apps/android/app/build/outputs/apk/debug/app-debug.apk`.
2. Transfer to phone or install via ADB:
   ```cmd
   adb install -r apps\android\app\build\outputs\apk\debug\app-debug.apk
   ```
3. Open **Your PC** on your mobile device.
4. Set PC server URL using the top-right **PC SERVER** button:
   - For local Wi-Fi: use your PC's LAN IP, such as `https://<YOUR_PC_LAN_IP>:3301`.
   - For internet / WAN: enter your secure HTTPS public domain.
   - *Important:* Do not use `127.0.0.1` or `localhost` on Android unless active ADB reverse port forwarding is configured.

---

## 3. Web Dashboard (PC Browser)
```cmd
# Start backend relay
npm --workspace=apps/server run start

# Start web frontend server
npm --workspace=apps/web run start
```
On your PC, navigate to `https://localhost:3301` in any modern web browser. The HTTP compatibility endpoint remains available on port 3300 for local development.
