import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(process.env.YOURPC_DATA_DIR || path.resolve(here, '../data'));
const jsonFile = path.resolve(dataDir, 'store.json');
const sqliteFile = path.resolve(dataDir, 'yourpc.sqlite');

fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const digest = value => createHash('sha256').update(String(value)).digest('hex');

class SqliteStore {
  constructor(dbPath = sqliteFile) {
    this.dbPath = dbPath;
    this.db = new DatabaseSync(this.dbPath);
    this.initPragmas();
    this.runMigrations();
    this.migrateFromJson();
  }

  initPragmas() {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
    `);
  }

  runMigrations() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at INTEGER NOT NULL
      );
    `);

    const row = this.db.prepare('SELECT MAX(version) AS ver FROM schema_migrations').get();
    const currentVer = (row && row.ver) ? Number(row.ver) : 0;

    if (currentVer < 1) {
      this.db.exec(`
        BEGIN TRANSACTION;

        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          email TEXT UNIQUE NOT NULL,
          password_hash TEXT NOT NULL,
          salt TEXT NOT NULL,
          password_algorithm TEXT NOT NULL,
          token_version INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS devices (
          id TEXT PRIMARY KEY,
          user_id TEXT,
          name TEXT NOT NULL,
          pairing_code TEXT,
          pairing_expires_at INTEGER,
          token_hash TEXT,
          last_seen INTEGER NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS sessions (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          token_hash TEXT NOT NULL,
          expires_at INTEGER NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS password_resets (
          token_hash TEXT PRIMARY KEY,
          email TEXT NOT NULL,
          expires_at INTEGER NOT NULL,
          used INTEGER NOT NULL DEFAULT 0
        );

        INSERT INTO schema_migrations (version, applied_at) VALUES (1, unixepoch('subsec') * 1000);

        COMMIT;
      `);
    }
  }

  migrateFromJson() {
    if (!fs.existsSync(jsonFile)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
      const countRow = this.db.prepare('SELECT COUNT(*) AS count FROM users').get();
      if (countRow && countRow.count > 0) return; // Already populated

      this.db.exec('BEGIN TRANSACTION;');

      if (Array.isArray(parsed.users)) {
        const stmt = this.db.prepare(`
          INSERT OR IGNORE INTO users (id, email, password_hash, salt, password_algorithm, token_version, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        for (const u of parsed.users) {
          stmt.run(
            u.id,
            String(u.email).toLowerCase(),
            u.passwordHash,
            u.salt,
            u.passwordAlgorithm || 'scrypt',
            u.tokenVersion || 0,
            u.createdAt || Date.now()
          );
        }
      }

      if (Array.isArray(parsed.devices)) {
        const stmt = this.db.prepare(`
          INSERT OR REPLACE INTO devices (id, user_id, name, pairing_code, pairing_expires_at, token_hash, last_seen)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        for (const d of parsed.devices) {
          const tHash = d.tokenHash || (d.token ? digest(d.token) : null);
          stmt.run(d.id, d.userId || null, d.name, d.pairingCode || null, d.pairingExpiresAt || null, tHash, d.lastSeen || Date.now());
        }
      }

      if (Array.isArray(parsed.passwordResets)) {
        const stmt = this.db.prepare(`
          INSERT OR REPLACE INTO password_resets (token_hash, email, expires_at, used)
          VALUES (?, ?, ?, ?)
        `);
        for (const r of parsed.passwordResets) {
          stmt.run(r.tokenHash, r.email, r.expiresAt, r.used ? 1 : 0);
        }
      }

      this.db.exec('COMMIT;');
      console.log('[SQLite Store] Successfully migrated data from JSON store into SQLite.');
    } catch (err) {
      console.error('[SQLite Store] JSON Migration error:', err.message);
    }
  }

  // Backup and restore helpers
  backup(backupPath) {
    fs.copyFileSync(this.dbPath, backupPath);
    return backupPath;
  }

  // Public Compatibility API
  get data() {
    const devices = this.db.prepare(`
      SELECT id, user_id AS userId, name, pairing_code AS pairingCode,
             pairing_expires_at AS pairingExpiresAt, token_hash AS tokenHash, last_seen AS lastSeen
      FROM devices
    `).all();
    return { devices };
  }

  findUserByEmail(email) {
    if (typeof email !== 'string') return null;
    const normalized = email.trim().toLowerCase();
    const row = this.db.prepare(`
      SELECT id, email, password_hash AS passwordHash, salt, password_algorithm AS passwordAlgorithm,
             token_version AS tokenVersion, created_at AS createdAt
      FROM users WHERE email = ?
    `).get(normalized);
    return row || null;
  }

  findUserById(id) {
    const row = this.db.prepare(`
      SELECT id, email, password_hash AS passwordHash, salt, password_algorithm AS passwordAlgorithm,
             token_version AS tokenVersion, created_at AS createdAt
      FROM users WHERE id = ?
    `).get(id);
    return row || null;
  }

  addUser(user) {
    this.db.prepare(`
      INSERT INTO users (id, email, password_hash, salt, password_algorithm, token_version, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      user.id,
      String(user.email).toLowerCase(),
      user.passwordHash,
      user.salt,
      user.passwordAlgorithm || 'scrypt',
      user.tokenVersion || 0,
      user.createdAt || Date.now()
    );
    return user;
  }

  revokeUserTokens(userId) {
    this.db.exec('BEGIN TRANSACTION;');
    try {
      const result = this.db.prepare('UPDATE users SET token_version = COALESCE(token_version, 0) + 1 WHERE id = ?').run(userId);
      this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
      this.db.exec('COMMIT;');
      return result.changes > 0;
    } catch (e) {
      this.db.exec('ROLLBACK;');
      throw e;
    }
  }

  createSession({ id, userId, tokenHash, expiresAt }) {
    const now = Date.now();
    this.db.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?').run(userId, now);
    this.db.prepare(`
      INSERT INTO sessions (id, user_id, token_hash, expires_at)
      VALUES (?, ?, ?, ?)
    `).run(id, userId, tokenHash, expiresAt);
  }

  findActiveSession(id, userId) {
    if (typeof id !== 'string' || !id || typeof userId !== 'string' || !userId) return null;
    const now = Date.now();
    return this.db.prepare(`
      SELECT id, user_id AS userId, token_hash AS tokenHash, expires_at AS expiresAt
      FROM sessions WHERE id = ? AND user_id = ? AND expires_at > ?
    `).get(id, userId, now) || null;
  }

  revokeSession(id) {
    if (typeof id !== 'string' || !id) return false;
    const result = this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
    return result.changes > 0;
  }

  getDevicesByUserId(userId) {
    return this.db.prepare(`
      SELECT id, user_id AS userId, name, pairing_code AS pairingCode,
             pairing_expires_at AS pairingExpiresAt, token_hash AS tokenHash, last_seen AS lastSeen
      FROM devices WHERE user_id = ?
    `).all(userId);
  }

  findDeviceById(id) {
    const row = this.db.prepare(`
      SELECT id, user_id AS userId, name, pairing_code AS pairingCode,
             pairing_expires_at AS pairingExpiresAt, token_hash AS tokenHash, last_seen AS lastSeen
      FROM devices WHERE id = ?
    `).get(id);
    return row || null;
  }

  findDeviceByPairingCode(code) {
    const now = Date.now();
    const row = this.db.prepare(`
      SELECT id, user_id AS userId, name, pairing_code AS pairingCode,
             pairing_expires_at AS pairingExpiresAt, token_hash AS tokenHash, last_seen AS lastSeen
      FROM devices WHERE pairing_code = ? AND pairing_expires_at > ? AND user_id IS NULL
    `).get(code, now);
    return row || null;
  }

  findDeviceByToken(token) {
    if (typeof token !== 'string' || token.length < 32) return null;
    const tokenHash = digest(token);
    const row = this.db.prepare(`
      SELECT id, user_id AS userId, name, pairing_code AS pairingCode,
             pairing_expires_at AS pairingExpiresAt, token_hash AS tokenHash, last_seen AS lastSeen
      FROM devices WHERE token_hash = ?
    `).get(tokenHash);
    return row || null;
  }

  upsertDevice(device) {
    this.db.prepare(`
      INSERT INTO devices (id, user_id, name, pairing_code, pairing_expires_at, token_hash, last_seen)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        user_id = excluded.user_id,
        name = excluded.name,
        pairing_code = excluded.pairing_code,
        pairing_expires_at = excluded.pairing_expires_at,
        token_hash = coalesce(excluded.token_hash, devices.token_hash),
        last_seen = excluded.last_seen
    `).run(
      device.id,
      device.userId || null,
      device.name,
      device.pairingCode || null,
      device.pairingExpiresAt || null,
      device.tokenHash || null,
      device.lastSeen || Date.now()
    );
    return device;
  }

  removeDevice(deviceId) {
    this.db.prepare('DELETE FROM devices WHERE id = ?').run(deviceId);
  }

  createPasswordReset(email, tokenHash, expiresAt) {
    const now = Date.now();
    this.db.prepare('DELETE FROM password_resets WHERE expires_at <= ? OR used = 1').run(now);
    this.db.prepare(`
      INSERT OR REPLACE INTO password_resets (token_hash, email, expires_at, used)
      VALUES (?, ?, ?, 0)
    `).run(tokenHash, email, expiresAt);
  }

  findValidResetToken(tokenHash) {
    const now = Date.now();
    const row = this.db.prepare(`
      SELECT token_hash AS tokenHash, email, expires_at AS expiresAt, used
      FROM password_resets WHERE token_hash = ? AND used = 0 AND expires_at > ?
    `).get(tokenHash, now);
    return row || null;
  }

  markResetTokenUsed(tokenHash) {
    this.db.prepare('UPDATE password_resets SET used = 1 WHERE token_hash = ?').run(tokenHash);
  }

  updateUserPassword(email, hash, salt, algorithm) {
    const user = this.findUserByEmail(email);
    if (!user) return false;
    this.db.exec('BEGIN TRANSACTION;');
    try {
      this.db.prepare(`
        UPDATE users SET
          password_hash = ?,
          salt = ?,
          password_algorithm = ?,
          token_version = token_version + 1
        WHERE id = ?
      `).run(hash, salt, algorithm, user.id);

      this.db.prepare('DELETE FROM password_resets WHERE email = ?').run(user.email);
      this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
      this.db.exec('COMMIT;');
      return true;
    } catch (e) {
      this.db.exec('ROLLBACK;');
      throw e;
    }
  }
}

export const store = new SqliteStore();
