# Your PC — Release Readiness (2026-12-02)

**Current verdict: NOT READY FOR PUBLIC RELEASE.** Core repairs and automated verification have progressed, but physical-device, firewall, Git-history, and release-signing work remains.

## Verified

- [x] Connection Doctor payload and UI timeout handling repaired.
- [x] Android manual pairing now targets the existing `btnSubmitPair` control.
- [x] Android dashboard uses HTTPS on port 3301; API uses HTTPS/WSS on port 4443.
- [x] Android cleartext traffic disabled globally; TLS certificate is checked before a user-approved pin is stored.
- [x] Unauthenticated UDP discovery no longer silently pins its advertised certificate fingerprint.
- [x] QR fingerprint is treated as an expected value and compared against the actual TLS certificate before the user can trust it.
- [x] Local Android connection and public HTTPS-domain routing are supported in the client.
- [x] File Manager paths are confined to separate authenticated account workspaces; traversal, cross-account access, symlink, junction, and Windows short-path protections are covered by tests.
- [x] WebSocket client authentication deadline and message rate limiting are active.
- [x] Logout revokes previously issued access tokens and closes the user's authenticated sockets.
- [x] Shell policy blocks caret/backtick/quote token obfuscation and encoded PowerShell commands.
- [x] Agent bootstrap uses the server's shared secret; a fresh 256-bit secret is configured in the ignored local `.env`.
- [x] Installer reads the server bootstrap secret or accepts `-BootstrapSecret`; it no longer creates a mismatched agent-only secret.
- [x] HTTP/WS compatibility is disabled when `NODE_ENV=production`, unless explicitly overridden; HTTPS-only production web-server behavior was tested.
- [x] Android debug APK built successfully after the TLS and pairing changes.
- [x] Automated tests: **29/29 passed**.
- [x] Clean-copy verification: `npm ci`, `npm test` (**29/29**), and `npm audit` passed.
- [x] Dependency audit: **0 vulnerabilities**.
- [x] Local HTTPS API health and dashboard returned HTTP 200; LAN-origin CORS preflight returned 204.
- [x] Connection Doctor function returned 10 checks: 9 PASS and 1 NOT_TESTED (external/global relay configuration).
- [x] Responsive audit previously recorded zero horizontal overflow at 360, 375, 390, 412, 430, and 1280 px.
- [x] `git diff --check` passes.
- [x] Current working-tree documentation/source scan found no matching personal email, local Windows username path, phone serial, private IPs, or unrelated project names.

## Still pending

- [ ] Install and verify the latest APK on the physical Android device. `adb devices -l` currently reports no connected device.
- [ ] Test camera QR scanning, first-certificate approval, mouse/keyboard control, Task Manager, file access, and reconnect behavior on the phone.
- [ ] Apply the local-subnet-only Windows Firewall rule for TCP 3300, 3301, 4000, 4443 and UDP 4011. The script is updated, but administrator elevation was not confirmed.
- [ ] Configure and verify the email provider before enabling password-reset email.
- [ ] Configure a production certificate/trust chain and verify the production WSS agent connection end to end.
- [ ] Complete an independent penetration test and production-mode backend verification.
- [ ] Create and protect a release-signing keystore; the current APK is **debug-signed** and must not be distributed as a public release.
- [ ] Sanitize the existing Git history. Earlier commits contain personal/machine-specific details; current working files were scrubbed, but historical commits were not rewritten.
- [ ] Review and reconcile the pre-existing modified/deleted/untracked working-tree entries before staging.
- [ ] Configure a Git remote only after approval. No remote is currently configured and nothing has been pushed.

## Release controls

- No changes were made to the separate rental marketplace or personal-assistant projects.
- No Git history rewrite, commit, remote configuration, or push was performed.
- Existing data and user files were preserved.
- The release APK and historical reports are not evidence of a current public-release build.


---

## Current pre-publication audit — 2026-12-08

**Current verdict: NOT READY FOR PUBLICATION.** This section supersedes older readiness summaries where they conflict; historical test reports remain historical evidence, not current release approval.

### Safe cleanup completed
- Removed the generated Android APK from Git's index. The local APK file was preserved; it is not a public release artifact.
- Updated the README to state that APKs are built locally and are not committed.
- Updated the documented Node.js minimum to 24.0 because the server imports the built-in node:sqlite module.
- Corrected the architecture description to identify the relay as local-first.
- Corrected the security documentation to describe SQLite persistence and consistent backup/restore requirements.

### Current checks and limitations
- The current full test suite passed 46/46. The dependency audit was blocked by the local npm EALLOWSCRIPTS policy before advisory results were returned.
- The working tree contains many pre-existing modified, deleted, and untracked files. Review the complete diff before staging.
- No Git remote is configured. No commit or push has been made.
- Earlier Git commits contain machine/network identifiers and device-specific test details. Current working-tree cleanup does not remove those values from Git history.
- Git history has not been rewritten. Do not publish this repository publicly until the history has been reviewed and sanitized.
- The existing APK is debug-signed and must not be distributed as a release build.
- Physical Android testing of the latest source, production TLS verification, firewall scope verification, password-reset delivery, and independent penetration testing remain release blockers.

### Publication gates still required
- Resolve the local npm EALLOWSCRIPTS audit blocker, obtain a successful npm audit --audit-level=moderate result, and complete clean-clone npm ci verification.
- Review current and historical repository content for secrets, personal identifiers, device identifiers, local paths, and private network details.
- Verify the final tracked file list excludes .env, backups, certificates, databases, logs, build caches, and APK/AAB artifacts.
- Complete physical-device testing on a clean install.
- Create and protect a release signing key; build and verify a release-signed APK.
- Verify the local-subnet firewall rules and TLS certificate trust behavior.
- Complete an independent security review before any public/internet-facing deployment.
- Obtain explicit approval before rewriting Git history, configuring a remote, committing, or pushing.


### Results from this audit run — 2026-12-08
- [x] Full root test suite: 46 passed, 0 failed; the root pretest build completed successfully.
- [x] `git diff --check`: exit code 0.
- [x] Current working-tree scan for known local IPv4 addresses, machine name, Android device serial, phone model, and user-profile paths: no matches in the scanned source/documentation locations.
- [x] Confirmed the tracked Android APK was removed from the Git index while the local file remained present.
- [ ] Dependency audit: blocked before advisory results by npm error EALLOWSCRIPTS from the machine-level npm script-allowlist policy. No vulnerability-free claim is made. Resolve in a controlled CI or npm configuration review without weakening lifecycle-script controls.
- [ ] Historical scan found machine/network identifiers in earlier commits (including commits 96c4465, 87b7c60, 554fd55 and 4f9da20). Those commits remain in history; public release is blocked until a history sanitization plan is reviewed and explicitly approved.

### Follow-up verification — 2026-12-08 evening (supersedes conflicting items above)
- [x] Current root test suite: 54 passed, 0 failed; workspace build completed.
- [x] `npm audit --audit-level=moderate`: 0 vulnerabilities.
- [x] `git diff --check` and syntax checks for the updated web and Windows-agent JavaScript passed.
- [x] Resend `re_` key configured in the ignored local `.env`; mailer configuration is complete and Resend accepted a test API send. A real account inbox delivery and reset-token completion are still unverified.
- [x] Current local HTTPS API health is UP; TLS certificate SAN includes current local addresses; UDP discovery responder is listening.
- [x] Android release APK v1.1.1 (`com.yourpc.mobile`, version code 3) verified with APK Signature Scheme v2 and one RSA-3072 signer.
- [x] File Manager account isolation, permitted Windows folders, cross-user denial, junction/symlink blocking, discovery, pairing-code, and security tests pass in the automated suite.
- [x] Power Options UI now displays request success/failure responses; the Windows agent returns structured power-action errors. A real shutdown/restart was not triggered during this audit.
- [ ] Physical Android installation and live Wi-Fi pairing remain blocked because `adb devices -l` reports no connected phone.
- [ ] Firewall rules remain unapplied: the active Ethernet network is Public and the session is not elevated. Do not broaden access; use the LocalSubnet-only installer after the trusted LAN is Private and an administrator approves.
- [ ] Real registered-account password recovery, external-browser reset-link trust, and physical TLS/WSS verification remain outstanding.
- [ ] No commit or push was made. Public release remains blocked by physical-device, firewall, history/privacy, remote/CI, and independent security-review gates.


## Current verification — 12 December 2026

- [x] `npm test`: workspace build succeeded; 54 tests passed, 0 failed.
- [x] `node --check apps/web/src/app.js` and `node --check apps/windows-agent/src/index.js` passed.
- [x] `git diff --check` passed.
- [x] Only the five already-modified files remain changed; test/build runs introduced no additional tracked-file changes. No existing changes were discarded.
- [x] Candidate `main` history currently contains commits `9197959` and `8b56fd5`; keep the older local `master` branch out of any public push.
- [x] `npm audit --audit-level=moderate`: **0 vulnerabilities**. The initial `EALLOWSCRIPTS` error was caused by the inherited `npm_config_allow_scripts` environment variable from the remote npm-exec session; it was removed only from the audit process, and the user's `.npmrc` was left unchanged.
- [x] Fresh local clone of sanitized `main`: `npm ci` succeeded; `npm test` passed 54/54; `npm audit --audit-level=moderate` found 0 vulnerabilities.
- [ ] Android release rebuild/signature and physical Android installation were not re-run during this 12 Dec check; prior report entries for these are historical only.
- [ ] VM installation/testing is pending selection of the guest OS and administrator approval for VirtualBox installation. Hardware virtualization is enabled; host is an AMD A8-5600K with 2 cores/4 threads and 14 GB RAM. At inspection, free RAM was approximately 6.7 GB, F: had approximately 81.7 GB free, and C: approximately 24.7 GB free. No VirtualBox/VMware installation was detected.
- [ ] No Git commit, remote push, GitHub repository creation, Windows Firewall change, or system shutdown/restart was performed.

**Current decision:** Not ready for public GitHub publication until VM and physical-device checks are completed as appropriate, remaining security/TLS/email gates are reviewed, and the owner approves publication.


## VM test environment — 12 December 2026

- [x] Oracle VirtualBox 7.2.22 installed on the Windows host. The downloaded installer matched Oracle's published SHA-256 (`afd0ff1656cbe04ed88ce619594ae021419d97cce89fa9bdc443e9a963f1713f`) and had a valid Oracle America, Inc. Authenticode signature.
- [x] Dedicated VM workspace created at `F:\YourPC-VM`; no project source or other application folders were moved.
- [x] `YourPC-Win10-Test` VM registered with a 32 GB dynamically allocated VDI on F:, 3 GB RAM, 2 virtual CPUs, and VirtualBox host-only networking (`<LOCAL_LAN_IP>/24`). Clipboard and drag-and-drop are disabled; no bridged adapter or internet-facing guest interface is configured.
- [ ] Guest OS installation pending: Microsoft Evaluation Center requires the Windows 10 Enterprise 90-day evaluation ISO download/registration. The official Microsoft download page has been opened in the host browser. Once the ISO is downloaded, verify its SHA-256 against Microsoft's published hash before attaching it and installing the guest.
- [ ] Run Your PC host/guest pairing, agent telemetry, file isolation, process controls, and power-action tests inside the isolated VM before publication.


## Current public-preview readiness — 14 December 2026

### Completed in the sanitized public-source worktree
- [x] Windows Agent pairing banner now explicitly says `ENTER THIS 8-CHARACTER CODE IN THE YOUR PC PHONE APP` and instructs the user to open Your PC → Pair PC.
- [x] `start-all.ps1` launches a newly started Windows Agent in a visible console; `-RestartAgent` targets only the detected Your PC agent process when its existing console is hidden.
- [x] Automatic agent startup script now requests a normal visible console instead of hiding and redirecting the pairing banner.
- [x] Added an automated pairing-display test covering the exact eight-character instruction and code presentation.
- [x] Root automated test suite: **56 passed, 0 failed**.
- [x] `npm audit --audit-level=moderate`: **0 vulnerabilities**.
- [x] Gitleaks scan of the remote `origin/main` history: **0 findings** after documenting two reviewed false positives (a non-secret `.env.example` placeholder and the public PBKDF2 algorithm label).
- [x] Gitleaks scan of current source/documentation worktree (excluding ignored local build/security-tool storage): **0 findings**.
- [x] Removed the pulled copy of the owner's installed phone APK from the build workspace; the installed phone app was not changed.
- [x] Added global APK/AAB ignore rules and changed `.env.example` secret values to empty placeholders.
- [x] Rewrote `INSTALLATION.md` with the new-user Windows/Android setup, pairing, troubleshooting and security restrictions.

### Still required before calling this a stable production release
- [ ] Create and protect a dedicated Android release-signing key; build a non-debuggable, release-signed APK and verify its signature. The existing NOTE 23 installation is debug-signed; a new release key will not update that installation in place.
- [ ] Verify the release APK on a clean physical Android installation. Do not uninstall the owner's existing NOTE 23 app as part of this task.
- [ ] Verify live LAN discovery, first TLS trust, phone pairing and PC control on a second clean user/device.
- [ ] Verify Windows Firewall rules on a trusted Private network; do not broaden firewall access or expose ports to the public internet.
- [ ] Complete independent penetration testing and a production-mode deployment review.
- [ ] Verify a real password-reset email end to end if email recovery is to be advertised as available; otherwise leave it documented as optional/unconfigured.

### Publication policy
- The GitHub `main` branch being prepared is the sanitized one-commit baseline; the old local development branches and stash are not to be pushed.
- Publish the repository as an **early-access / local-network preview**, not as a claim of production security or worldwide internet readiness.
- Keep any debug APK clearly labeled as a test-only preview. A stable public APK must be release-signed and non-debuggable.
- Never publish `.env`, device credentials, local databases, logs, certificates, release keystores, signing properties, or owner-specific verification evidence.
