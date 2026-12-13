# Your PC — Release Readiness Report

**Assessment date:** 12 December 2026 (current automated test and audit recheck; older build/email claims below remain historical unless explicitly reverified)
**Project:** Your PC — local-network-first Windows PC remote management
**Release branch prepared:** sanitized `main` (two commits); `origin` is configured but remote access is not verified, and no push has been made.

## Checks and verification status

| Check | Result |
|---|---|
| Full automated test suite | **12 Dec:** 54 passed, 0 failed; workspace build completed |
| JavaScript syntax checks | **12 Dec:** web app and Windows agent passed `node --check` |
| Dependency audit | **12 Dec:** `npm audit --audit-level=moderate` passed; 0 vulnerabilities after removing only the inherited `npm_config_allow_scripts` variable from the audit process (user `.npmrc` unchanged) |
| Clean-copy lockfile installation | **12 Dec:** fresh local clone of sanitized `main`; `npm ci` succeeded; `npm test` passed 54/54; audit found 0 vulnerabilities |
| Git whitespace check | **12 Dec:** `git diff --check` passed |
| Android debug build | Historical 8 Dec result; not rebuilt on 12 Dec |
| Android signed release build | Historical 8 Dec result; not rebuilt on 12 Dec |
| Android APK signature | Historical 8 Dec verification; not rechecked on 12 Dec |
| PowerShell launcher/release scripts | Historical 8 Dec parser check; not rerun on 12 Dec |
| Public-source privacy scan | Historical targeted scan only; repeat a full secret/PII scan before publication |

## Android release signing

A new 3072-bit RSA Android release key was generated and validated. The keystore and signing properties are stored outside the source repository in a Windows-account-restricted directory. The Gradle release build reads the private properties through `YOURPC_SIGNING_PROPERTIES`; release builds are refused when signing properties are missing.

The signed APK was verified with one signer using APK Signature Scheme v2.

- Application ID: `com.yourpc.mobile`
- Version name: `1.1.1`
- Version code: `3`
- Minimum SDK: `26`
- Target SDK: `34`

**Important:** Back up the keystore and its password securely to separate protected storage. Do not lose or regenerate the key after distributing an APK; future updates must use the same signing identity.

## Git and public-source hygiene

- A recoverable pre-publication backup was created on the local PC.
- The existing `master` history contains earlier machine/network identifiers. It is retained locally and must not be pushed to a public repository.
- A separate sanitized `main` history was created from root commit `9197959`; current `main` contains that root plus the follow-up release-readiness commit. The older `master` history remains local-only and must not be pushed.
- Historical machine-specific test reports, screenshots and release artifacts are excluded from the public source branch.
- The real LAN addresses in discovery test fixtures were replaced with documentation-only test addresses.
- The root `package-lock.json` is included in the release source; the isolated `npm ci` check passed.
- GitHub Actions is configured to run on `main`, using Node.js 24, `npm ci`, `npm test` and `npm audit`.

## Email password recovery — revalidated 8 December 2026

A valid-format Resend `re_` API key is now configured in the ignored project-local `.env`. The server was restarted and the mailer reports all required settings present. The key value is not included in this report.

A test email request was accepted by the Resend API (message ID recorded locally; no key or token was printed). This confirms API authentication and request acceptance, **not delivery to a real mailbox**. The configured sender identity is intentionally omitted; provider-side domain status and real recipient delivery still require verification.

`PUBLIC_APP_URL` currently points to the LAN HTTPS dashboard at `https://<PC_LAN_IP>:3301`. The per-PC self-signed certificate includes the current LAN IP in its Subject Alternative Name and is pinned after user approval inside the Android app. A reset link opened in an external browser has not been tested and may require separate certificate trust handling. A real registered-account password-reset and one-time token completion test remains outstanding.

## GitHub status

The authenticated GitHub account currently has no accessible repository named `Your-PC`. The local Git remote `origin` is now configured for the intended `Your-PC` GitHub repository, but that repository must still be created before the sanitized `main` branch can be pushed. It should remain private during the initial upload and validation; public visibility should be enabled only after the owner approves publication.

GitHub Actions has not run yet because the repository/remote is not available.

## Not verified / remaining gates

1. **GitHub repository creation and first push:** `origin` is configured, but remote existence/access and the first push have not been verified. No push was performed.
2. **GitHub Actions result:** pending a successful first push.
3. **Email recovery end to end:** the valid key is configured and Resend accepted a test request, but a real registered-account inbox delivery, sender-domain verification, reset-link opening, and one-time token completion remain unverified.
4. **Physical Android device test:** not performed in this run; `adb devices -l` returned no connected phone.
5. **Windows Firewall:** no Your PC inbound rules are currently installed. The active Ethernet profile is Public and this session is not elevated; the installer intentionally refuses to change network profiles or broaden access. Apply the LocalSubnet-only rules after the trusted home network is set to Private and an administrator approves.
6. **Production TLS / WSS:** local HTTPS health succeeds and the certificate SAN includes current LAN addresses. Android first-trust, WebView WSS, and reset-link behavior still require physical-device verification.
7. **Shutdown / restart:** response reporting was repaired in the UI and agent. A real shutdown/restart was not triggered because it would interrupt the PC; verify with the phone while present and confirm the Windows response status.
8. **Independent penetration test:** not performed.
9. **Public relay / internet connectivity:** not part of the current local-network-first release and not verified.
10. **Production distribution:** the signed APK is verified locally; Google Play policy compliance and store publication are not covered.

## Release decision

**Not yet approved for public publication.** The current local test suite passes and the release APK signature verifies, but physical Android verification, firewall configuration, end-to-end password recovery, production TLS validation, remote/CI verification, and independent security review remain outstanding. Do not describe the project as fully production-ready or independently security-certified.


## VM environment status — 12 December 2026

Oracle VirtualBox 7.2.22 is installed. Its installer was verified against Oracle's published SHA-256 and its Authenticode publisher signature was valid. A separate `YourPC-Win10-Test` VM is registered under `F:\YourPC-VM\machines`, with a 32 GB dynamically allocated disk on F:, 3 GB RAM, 2 vCPUs, and host-only networking only. Clipboard and drag-and-drop are disabled. The guest OS is not installed yet: Microsoft Evaluation Center requires registration/download of the Windows 10 Enterprise 90-day evaluation ISO. The official download page has been opened in the host browser. The VM must remain isolated because Windows 10 is out of ordinary support. Host/guest functional testing is still pending.
