# Your PC — API Documentation

## Base Architecture
- **Relay REST API:** `http://localhost:4000/api`
- **WebSocket Protocol:** `ws://localhost:4000` (or `wss://` in production)
- **Authentication:** Standard Bearer Tokens (`Authorization: Bearer <token>`)

---

## 1. Authentication Endpoints

### POST `/api/auth/register`
Creates a new user account.
```json
{
  "email": "user@example.com",
  "password": "StrongPassphrase123!"
}
```
**Response (201 Created):**
```json
{
  "success": true,
  "user": {
    "id": "usr_uuid",
    "email": "user@example.com"
  },
  "token": "signed_bearer_token"
}
```

### POST `/api/auth/login`
Authenticates an existing user.
```json
{
  "email": "user@example.com",
  "password": "StrongPassphrase123!"
}
```
**Response (200 OK):** Returns token and user session details.

### POST `/api/auth/forgot-password`
Initiates password recovery email.
```json
{
  "email": "user@example.com"
}
```

---

## 2. Device Pairing Endpoints

### POST `/api/devices/pair`
Pairs an active Windows Agent using the 8-character single-use code.
```json
{
  "code": "474WGDRK"
}
```
**Response (200 OK):**
```json
{
  "success": true,
  "device": {
    "id": "dev_uuid",
    "name": "My Windows PC",
    "pairedAt": 1795998000000
  }
}
```

### DELETE `/api/devices/:id`
Revokes an enrolled PC. Invalidates credentials immediately.

---

## 3. WebSocket Real-Time Messages

All WebSocket traffic uses the typed envelope format:
```json
{
  "version": "1.0.0",
  "type": "MESSAGE_TYPE",
  "id": "correlation_id",
  "payload": {},
  "timestamp": 1795998000000
}
```

### Supported Message Types
- `SYSTEM_METRICS_REPORT`: Telemetry broadcast (CPU, RAM, Disks, Battery).
- `INPUT_MOUSE_MOVE`, `INPUT_MOUSE_CLICK`, `INPUT_MOUSE_SCROLL`: Cursor input.
- `INPUT_KEYBOARD_TYPE`, `INPUT_KEYBOARD_KEY`: Keyboard simulation.
- `APP_LAUNCH`, `APP_CLOSE`: Quick launch applications.
- `PROCESS_LIST_REQUEST`, `PROCESS_KILL_REQUEST`: Task Manager operations.
- `CMD_EXECUTE`, `POWERSHELL_EXECUTE`: Restricted shell runner.
- `FILE_LIST_REQUEST`, `FILE_READ_REQUEST`, `FILE_WRITE_REQUEST`, `FILE_DELETE_REQUEST`, `FILE_MKDIR_REQUEST`, `FILE_RENAME_REQUEST`, `FILE_COPY_REQUEST`: File Manager operations.
- `DOCTOR_RUN_TESTS`: Diagnostic suite.
