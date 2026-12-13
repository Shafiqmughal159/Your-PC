# Security Policy

## Status

Your PC is an early-stage local development project. It has not undergone an independent penetration test or a full end-to-end security review. Do not expose it directly to the public internet or use it to manage a high-value workstation yet.

## Current safeguards

- Passwords are hashed with scrypt for new accounts. Legacy PBKDF2-SHA512 hashes remain verifiable for migration.
- Signed access tokens expire after 15 minutes. Password reset increments the user's token version and invalidates existing sessions.
- Reset tokens are stored as SHA-256 digests, expire after one hour, and are one-time use.
- Password recovery sends through Resend only when configured; there is no simulated success or token printed in the HTTP response.
- Agent enrollment requires a bootstrap secret; the server issues a per-device credential and stores only its hash.
- Pairing codes are eight characters, expire after five minutes, and are single-use.
- WebSocket bearer tokens are sent in the first authenticated frame rather than in the URL.
- API CORS is restricted to explicit configured origins.
- WebSocket frames have a size limit and compression is disabled.
- File access defaults to the current Windows user's profile, checks resolved paths, and rejects symbolic-link paths.
- Terminal commands require explicit UI confirmation unless they match a narrow read-only command list.
- Application launch uses an allowlist; process termination blocks critical Windows processes.
- The web server resolves and checks real paths before serving static files.

## Deployment requirements

- Use HTTPS for the dashboard/API and WSS for public relay connections.
- Configure a strong, unique `JWT_SECRET` and `AGENT_BOOTSTRAP_SECRET` (at least 32 random bytes each).
- Restrict `ALLOWED_ORIGINS` to exact trusted origins.
- Configure Resend credentials only in the server's private environment.
- Do not expose the development server directly to the internet.
- Run the server as a least-privileged Windows user; do not run it elevated unless a separately reviewed feature requires it.
- Keep the data directory and agent credential file private to the Windows account.
- Back up the SQLite database and its associated WAL state safely; test restoration from a consistent backup.
- Review dependency advisories before each release.

## Known limitations

- The server uses a local SQLite database. It is designed for a single-host deployment; multi-instance or horizontally scaled deployments require a separately reviewed shared persistence design and backup/restore testing.
- No refresh-token rotation, MFA, email verification, account recovery abuse telemetry, or centralized audit log is implemented.
- The web dashboard is not a native Android app; the Android workspace currently packages web assets only.
- Public relay deployment and external-network connectivity have not been tested.
- Some Windows input, audio, browser, and process operations depend on the interactive desktop session and may not work when the agent runs as a service or in another session.
- A local bootstrap secret remains sensitive until removed/rotated after enrollment.
- File operations are restricted to the current Windows user profile or explicitly configured roots. Small uploads are limited to 4 MB; large/resumable transfers are not implemented.
- No independent penetration test has been completed.

## Reporting

Do not publish exploit details publicly before coordinating a fix. Report suspected vulnerabilities privately to the repository maintainer.
