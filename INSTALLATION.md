# Your PC — New User Installation Guide

Your PC has two parts: a Windows host (the PC being controlled) and an Android controller (the phone). For this preview, both devices must be on the same trusted private Wi-Fi network. Do not expose the service ports to the public internet.

## Requirements

- Windows 10 or 11, 64-bit.
- Node.js 24 or later and npm (included with Node.js).
- Git (optional if you download the repository ZIP).
- Android 8.0 (API 26) or later.
- A trusted Wi-Fi network shared by the Windows PC and Android phone.

## 1. Download the project

After the GitHub repository is public, open [Your PC on GitHub](https://github.com/Shafiqmughal159/Your-PC).

Choose **Code → Download ZIP**, extract the ZIP, and open PowerShell in the extracted `Your-PC` folder. Alternatively, use Git:

```powershell
git clone https://github.com/Shafiqmughal159/Your-PC.git
Set-Location .\Your-PC
```

## 2. Set up the Windows PC host

Install dependencies and build the shared packages:

```powershell
npm ci
npm run build
Copy-Item .env.example .env
```

Create two different random 256-bit secrets and write them into `.env` without displaying them:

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

Keep `.env` private. Do not upload it, paste it into support requests, or share either secret. The defaults are for a local single-PC host; do not configure public port forwarding.

Start the backend, dashboard and Windows agent:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start-all.ps1
```

The backend and dashboard run in the background. The Windows Agent opens a **visible console window**. Its pairing banner must show:

```text
ENTER THIS 8-CHARACTER CODE IN THE YOUR PC PHONE APP:
>>> PAIRING CODE : [  ABCD2345  ] <<<
```

The example code above is illustrative only. Enter the actual eight-character code shown on your own Windows Agent console. It expires after five minutes and is single-use. If the agent is already running but its code window is not visible, run:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start-all.ps1 -RestartAgent
```

This option restarts only the detected Your PC Windows Agent process; it does not terminate unrelated applications.

Open `https://localhost:3301` in a browser on the Windows PC. If Windows Firewall prompts, allow access only on a trusted **Private** network. The optional firewall helper is `scripts/enable-lan-firewall.ps1`; review its scope before running it elevated.

## 3. Install Your PC on Android

1. Open the repository's **Releases** page: [Your PC releases](https://github.com/Shafiqmughal159/Your-PC/releases).
2. Download the APK asset from the latest release. For a preview release, the asset name and release notes identify whether it is a debug or production-signed build.
3. Open the APK on the phone. If Android asks, allow your browser or file manager to install unknown apps for this installation.
4. Review the app name **Your PC** and install it.
5. Connect the phone to the same trusted Wi-Fi as the Windows PC.

Android may prevent a production-signed APK from updating an earlier debug-signed installation of the same package. If Android reports a signature conflict, do not delete the existing app unless you have backed up anything important. A clean install may require uninstalling the earlier version first.

## 4. Pair the phone with Windows

1. Keep the Windows Agent console open.
2. On Android, open **Your PC** and use the PC discovery / server setup screen.
3. Select the discovered PC, or enter `https://<PC-LAN-IP>:3301`. Find the LAN address on Windows with `ipconfig`; do not post it publicly.
4. Verify the first-time TLS certificate prompt belongs to the PC you intend to connect to before trusting it.
5. Register or sign in in the app.
6. Enter the **eight-character pairing code displayed in the Windows Agent console**. Do not use a code from a screenshot, an old log, or another computer.
7. Confirm the PC appears online in the app.

The code is short-lived and single-use. If it expires, use the current code shown in the Windows Agent console.

## Troubleshooting

- **No code is visible:** Check that the Windows Agent console is open. Run `start-all.ps1 -RestartAgent` from the repository folder. Do not start multiple agent copies manually.
- **Phone cannot discover the PC:** Confirm both devices are on the same Wi-Fi, the Windows network profile is Private, and Windows Firewall permits the app's local-network traffic.
- **Dashboard does not open:** Check the local services and open `https://localhost:3301` on Windows. The API health endpoint is `http://127.0.0.1:4000/api/health`.
- **TLS warning:** Do not bypass a certificate warning blindly. Verify the PC identity and certificate fingerprint through the trusted first-time pairing flow.
- **Pairing code rejected:** Use the current code, check the five-minute expiry, and make sure the phone is connecting to the same PC that displays the code.

## Important security limitations

- This is an early-stage local-network-first project. It has not completed an independent penetration test.
- Do not expose ports 3300, 3301, 4000 or 4443 directly to the internet, and do not configure router port forwarding for this preview.
- Keep `.env`, agent credentials, local database files, logs, certificates and signing keys private.
- The source-based Windows setup is not yet a one-click installer. It requires Node.js, dependency installation, secret configuration and PowerShell startup.
- Read [SECURITY.md](SECURITY.md) and [RELEASE-CHECKLIST.md](RELEASE-CHECKLIST.md) before using the app on a sensitive PC.

## Development and testing

```powershell
npm test
npm audit --audit-level=moderate
npm run build:android
```

A production Android APK must be built with a private release keystore using `scripts/build-android-release.ps1`. Never publish the keystore or signing properties file.
