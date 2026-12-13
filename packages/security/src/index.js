import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

export async function hashPassword(plainPassword, salt = null) {
  if (typeof plainPassword !== 'string' || plainPassword.length < 12 || plainPassword.length > 128) {
    throw new Error('Password must be between 12 and 128 characters');
  }
  const saltBuffer = salt ? Buffer.from(salt, 'hex') : crypto.randomBytes(32);
  return new Promise((resolve, reject) => {
    crypto.scrypt(plainPassword, saltBuffer, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (err, derivedKey) => {
      if (err) return reject(err);
      resolve({ hash: derivedKey.toString('hex'), salt: saltBuffer.toString('hex'), algorithm: 'scrypt' });
    });
  });
}

export async function verifyPassword(plainPassword, storedHash, storedSalt, algorithm = 'scrypt') {
  if (typeof plainPassword !== 'string' || typeof storedHash !== 'string' || typeof storedSalt !== 'string') return false;
  try {
    let derived;
    if (algorithm === 'pbkdf2-sha512') {
      derived = await new Promise((resolve, reject) => crypto.pbkdf2(plainPassword, Buffer.from(storedSalt, 'hex'), 100000, 64, 'sha512', (e, key) => e ? reject(e) : resolve(key)));
    } else {
      derived = await new Promise((resolve, reject) => crypto.scrypt(plainPassword, Buffer.from(storedSalt, 'hex'), 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, key) => e ? reject(e) : resolve(key)));
    }
    const expected = Buffer.from(storedHash, 'hex');
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch { return false; }
}

export function generateSecureToken(byteLength = 32) {
  if (!Number.isInteger(byteLength) || byteLength < 16 || byteLength > 128) throw new Error('Invalid token length');
  return crypto.randomBytes(byteLength).toString('hex');
}

export function hashOpaqueToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

export function generatePairingCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const limit = Math.floor(256 / chars.length) * chars.length;
  let code = '';
  while (code.length < 8) {
    for (const byte of crypto.randomBytes(16)) {
      if (byte < limit) code += chars[byte % chars.length];
      if (code.length === 8) break;
    }
  }
  return code;
}

export function signPayload(payload, secret) {
  if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32) throw new Error('Signing secret must contain at least 32 bytes');
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  return data + '.' + signature;
}

export function verifySignedPayload(token, secret) {
  try {
    if (typeof token !== 'string' || token.length > 8192 || typeof secret !== 'string' || Buffer.byteLength(secret) < 32) return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [data, signature] = parts;
    const expected = crypto.createHmac('sha256', secret).update(data).digest();
    const actual = Buffer.from(signature, 'base64url');
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (!payload || typeof payload !== 'object' || !Number.isFinite(payload.exp) || Date.now() >= payload.exp) return null;
    return payload;
  } catch { return null; }
}

const PROHIBITED_PATTERNS = [
  /\bformat\b/i, /\b(cipher\s+\/w|vssadmin\s+delete|wbadmin\s+delete)\b/i,
  /\b(bcdedit|diskpart|mountvol)\b/i, /\b(reg\s+delete)\b/i,
  /\b(shutdown|restart-computer|stop-computer)\b/i,
  /\b(rmdir|rd|remove-item|del|erase)\b.*(?:\/s|\/q|-recurse|-force)/i,
  /\b(del|erase|rd|rmdir|remove-item)\b.*(\\windows|\\system32|\\program files)/i
];
const READ_ONLY_COMMANDS = /^(whoami|hostname|ipconfig|systeminfo|tasklist|ver|Get-Date|Get-Location|Get-Process|Get-Service|Get-ComputerInfo|Get-ChildItem|pwd|dir|ls)$/i;

export function classifyCommandRisk(command) {
  if (typeof command !== 'string' || !command.trim() || command.length > 4096) return { level: 'PROHIBITED', reason: 'Command is empty or exceeds the 4096-character limit' };
  const trimmed = command.trim();
  const normalized = trimmed.replace(/[\^'\x22\x60]/g, '').replace(/\s+/g, ' ');
  const encodedPowerShell = /(?:^|\s)-(?:e|en|enc|enco|encodedcommand)(?=\s|$)/i.test(trimmed);
  if (encodedPowerShell) return { level: 'PROHIBITED', reason: 'Encoded PowerShell commands are blocked by the local safety policy' };
  if (PROHIBITED_PATTERNS.some(pattern => pattern.test(trimmed) || pattern.test(normalized))) return { level: 'PROHIBITED', reason: 'This command is blocked by the local safety policy' };
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(trimmed)) return { level: 'PROHIBITED', reason: 'Control characters are not permitted' };
  if (READ_ONLY_COMMANDS.test(trimmed)) return { level: 'LOW', reason: 'Recognized read-only command' };
  return { level: 'HIGH', reason: 'Commands that can change files, settings, processes, or system state require explicit confirmation' };
}

const BLOCKED_SYSTEM_SEGMENTS = new Set([
  'windows',
  'system32',
  'syswow64',
  'winsxs',
  'program files',
  'program files (x86)',
  'programdata',
  'appdata',
  '$recycle.bin',
  'system volume information',
  'recovery',
  'perflogs',
  'boot',
  'msocache',
  'inetpub',
  '.yourpc',
  '.ssh',
  '.aws',
  '.azure',
  '.gnupg',
  '.kube',
  '.docker',
  '.config'
]);

const SENSITIVE_FILE_PATTERN = /^(?:\.env(?:\..+)?|.*\.(?:pem|key|p12|pfx|kdbx|jks|keystore|ppk|ovpn)|id_(?:rsa|dsa|ecdsa|ed25519)(?:\..+)?|authorized_keys|known_hosts|\.netrc|\.npmrc|\.pypirc|\.git-credentials|\.htpasswd|ntuser\.dat.*|sam|security|system|software|wallet\.dat|login data|cookies|web data|local state|credentials?(?:\..+)?|secrets?(?:\..+)?|.*(?:credential|password|secret|token).*)$/i;

const WRITE_OPERATIONS = new Set(['create', 'write', 'rename', 'delete']);
const ALL_FILE_OPERATIONS = new Set(['list', 'read', 'create', 'write', 'rename', 'copy', 'delete']);
const DEFAULT_PERMITTED_USER_FOLDERS = ['Documents', 'Desktop', 'Downloads', 'Pictures'];

function isWindowsPlatform() {
  return process.platform === 'win32';
}

function normalizePathCase(value) {
  return isWindowsPlatform() ? String(value).toLowerCase() : String(value);
}

export function isPathWithinRoot(baseRoot, candidatePath) {
  const relative = path.relative(normalizePathCase(baseRoot), normalizePathCase(candidatePath));
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
}

export function getSafeWorkspaceUserId(userId) {
  const raw = String(userId || '').trim();
  if (/^[a-zA-Z0-9_-]+$/.test(raw)) return raw;
  const sanitized = raw.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/^_+|_+$/g, '') || 'user';
  const suffix = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 8);
  return `${sanitized.slice(0, 48)}_${suffix}`;
}

export function getUserPrivateWorkspaceRoot(userId, storageBaseDir = null) {
  if (typeof userId !== 'string' || !userId.trim()) {
    throw new Error('User context is required for private workspace isolation');
  }
  const baseStorageDir = storageBaseDir || process.env.YOURPC_STORAGE_ROOT || path.join(process.env.USERPROFILE || process.env.HOME || process.cwd(), '.yourpc', 'workspaces');
  return path.resolve(path.join(baseStorageDir, getSafeWorkspaceUserId(userId)));
}

export function validateRawFilePathSyntax(targetPath) {
  if (typeof targetPath !== 'string' || !targetPath.trim() || targetPath.length > 2048) {
    return { valid: false, error: 'A valid path is required' };
  }
  if (targetPath.includes('\0')) {
    return { valid: false, error: 'Null bytes are not permitted in paths' };
  }
  if (/[\r\n]/.test(targetPath)) {
    return { valid: false, error: 'Control characters are not permitted in paths' };
  }
  if (targetPath.startsWith('\\\\') || targetPath.startsWith('//')) {
    return { valid: false, error: 'Network UNC and device paths are not permitted' };
  }
  if (/^[A-Za-z]:(?![\\/])/.test(targetPath)) {
    return { valid: false, error: 'Drive-relative paths are not permitted' };
  }
  if (targetPath.slice(2).includes(':')) {
    return { valid: false, error: 'Alternate data streams and embedded colons are not permitted' };
  }
  if (isWindowsPlatform()) {
    const segments = targetPath.split(/[\\/]+/).filter(Boolean);
    for (const seg of segments) {
      if (seg !== '.' && seg !== '..' && /[. ]$/.test(seg)) {
        return { valid: false, error: 'Trailing dots or spaces in path names are not permitted' };
      }
    }
  }
  return { valid: true };
}

function getActiveWindowsUserProfile(options = {}) {
  return path.resolve(options.windowsUserProfile || process.env.YOURPC_USER_PROFILE || process.env.USERPROFILE || process.env.HOME || process.cwd());
}

export function isProtectedSystemOrCredentialPath(targetPath, options = {}) {
  const resolved = path.resolve(targetPath);
  const normalized = resolved.replace(/\\/g, '/').toLowerCase();
  const parts = normalized.split('/').filter(Boolean);

  // Block drive roots themselves (e.g., C:\, D:\)
  const volumeRoot = path.parse(resolved).root;
  if (normalizePathCase(resolved) === normalizePathCase(volumeRoot)) {
    return { blocked: true, reason: 'Direct drive-root browsing is disabled by security policy' };
  }

  const relativeToRoot = options.matchedRootPath
    ? path.relative(path.resolve(options.matchedRootPath), resolved).replace(/\\/g, '/').toLowerCase().split('/').filter(Boolean)
    : parts;

  // Block protected Windows OS and system directories anywhere in the full path
  const alwaysBlockedFull = new Set([
    'windows', 'system32', 'syswow64', 'winsxs',
    'program files', 'program files (x86)', 'programdata',
    '$recycle.bin', 'system volume information', 'recovery', 'perflogs', 'boot', 'msocache', 'inetpub'
  ]);
  for (const segment of parts) {
    if (alwaysBlockedFull.has(segment)) {
      return { blocked: true, reason: 'Protected Windows, application, or system folder is blocked' };
    }
  }

  // Block Windows Users root and any other Windows user's private profile directory first
  if (!options.allowOtherUserProfile) {
    const currentProfile = canonicalizeConfiguredRoot(getActiveWindowsUserProfile(options));
    const usersRoot = path.dirname(currentProfile);
    const currentUserFolder = path.basename(currentProfile).toLowerCase();

    const realProfile = canonicalizeConfiguredRoot(process.env.USERPROFILE || process.env.HOME || os.homedir());
    const realUsersRoot = path.dirname(realProfile);
    const realUserFolder = path.basename(realProfile).toLowerCase();

    const checkUsersTree = (treeRoot, allowedFolderName) => {
      if (!treeRoot || treeRoot === path.dirname(treeRoot)) return null;
      if (normalizePathCase(resolved) === normalizePathCase(treeRoot)) {
        return 'Windows Users directory cannot be browsed directly';
      }
      if (isPathWithinRoot(treeRoot, resolved)) {
        const rel = path.relative(treeRoot, resolved);
        const topFolder = rel.split(path.sep)[0]?.toLowerCase();
        if (topFolder && topFolder !== allowedFolderName) {
          return "Access denied: other Windows users' private folders are never accessible by default";
        }
      }
      return null;
    };

    const profileTreeBlock = checkUsersTree(usersRoot, currentUserFolder);
    if (profileTreeBlock) return { blocked: true, reason: profileTreeBlock };

    if (normalizePathCase(realUsersRoot) !== normalizePathCase(usersRoot)) {
      const realUsersBlock = checkUsersTree(realUsersRoot, realUserFolder);
      if (realUsersBlock) return { blocked: true, reason: realUsersBlock };
    }

    const systemDriveUsers = path.join(path.parse(realProfile).root || 'C:\\', 'Users');
    if (normalizePathCase(systemDriveUsers) !== normalizePathCase(usersRoot) && normalizePathCase(systemDriveUsers) !== normalizePathCase(realUsersRoot)) {
      const sysUsersBlock = checkUsersTree(systemDriveUsers, realUserFolder);
      if (sysUsersBlock) return { blocked: true, reason: sysUsersBlock };
    }
  }

  // Block AppData unless the matched root itself was explicitly placed under the system temp dir (automated tests)
  const appDataDir = process.env.APPDATA ? path.resolve(process.env.APPDATA) : null;
  const localAppDataDir = process.env.LOCALAPPDATA ? path.resolve(process.env.LOCALAPPDATA) : null;
  const tempRoot = canonicalizeConfiguredRoot(os.tmpdir());
  const canonicalMatchedRoot = options.matchedRootPath ? canonicalizeConfiguredRoot(options.matchedRootPath) : null;
  const underExplicitTempRoot = canonicalMatchedRoot && isPathWithinRoot(tempRoot, canonicalMatchedRoot) && normalizePathCase(canonicalMatchedRoot) !== normalizePathCase(tempRoot);
  if (!underExplicitTempRoot) {
    if ((appDataDir && isPathWithinRoot(appDataDir, resolved)) || (localAppDataDir && isPathWithinRoot(localAppDataDir, resolved))) {
      return { blocked: true, reason: 'Access denied: protected Windows application data folder is blocked' };
    }
    if (parts.includes('appdata')) {
      return { blocked: true, reason: 'Access denied: protected Windows application data folder is blocked' };
    }
  }

  // Block sensitive directories and hidden dotfiles/dotfolders inside the browsed tree
  for (const segment of relativeToRoot) {
    if (BLOCKED_SYSTEM_SEGMENTS.has(segment)) {
      if (segment === '.yourpc' && options.allowPrivateWorkspaceSegment === true) {
        continue;
      }
      return { blocked: true, reason: 'Protected Windows, application, or credential folder is blocked' };
    }
    if (!options.allowDotSegments && segment.startsWith('.') && segment !== '.' && segment !== '..') {
      return { blocked: true, reason: 'Hidden configuration and credential folders are blocked' };
    }
  }

  // Block sensitive credential/key/secret file names
  const leaf = parts.at(-1) || '';
  if (SENSITIVE_FILE_PATTERN.test(leaf)) {
    return { blocked: true, reason: 'Credential, key, and secret files are protected and blocked' };
  }

  return { blocked: false };
}

export function resolveFileAccessRoots(userId, policy = {}) {
  if (typeof userId !== 'string' || !userId.trim()) {
    throw new Error('Authenticated user context is required for File Manager access');
  }

  const workspaceRoot = getUserPrivateWorkspaceRoot(userId, policy.storageRoot);
  const roots = [
    {
      id: 'workspace',
      label: 'Your PC Private Workspace',
      path: workspaceRoot,
      canonicalPath: canonicalizeConfiguredRoot(workspaceRoot),
      writable: true,
      kind: 'workspace'
    }
  ];

  const ownerUserId = policy.ownerUserId || process.env.YOURPC_OWNER_USER_ID || '';
  const isOwner = !ownerUserId || ownerUserId === userId;

  const userFoldersAccess = String(policy.userFoldersAccess || process.env.YOURPC_USER_FOLDERS_POLICY || 'readonly').toLowerCase();
  if (isOwner && userFoldersAccess !== 'disabled') {
    const profileDir = getActiveWindowsUserProfile(policy);
    const folderNames = Array.isArray(policy.defaultUserFolders) ? policy.defaultUserFolders : DEFAULT_PERMITTED_USER_FOLDERS;
    for (const folderName of folderNames) {
      const folderPath = path.resolve(profileDir, folderName);
      if (fs.existsSync(folderPath)) {
        roots.push({
          id: `user_${folderName.toLowerCase()}`,
          label: folderName,
          path: folderPath,
          canonicalPath: canonicalizeConfiguredRoot(folderPath),
          writable: userFoldersAccess === 'readwrite',
          kind: 'user_folder'
        });
      }
    }
  }

  const sharedEntries = Array.isArray(policy.sharedFolders) ? [...policy.sharedFolders] : [];
  const envShared = [process.env.YOURPC_SHARED_FOLDERS || '', process.env.YOURPC_ALLOWED_ROOTS || '']
    .filter(Boolean)
    .join(';')
    .split(';')
    .map(v => v.trim())
    .filter(Boolean);

  for (const rawEntry of envShared) {
    let entryPath = rawEntry;
    let access = 'ro';
    if (/:rw$/i.test(rawEntry)) {
      entryPath = rawEntry.slice(0, -3);
      access = 'rw';
    } else if (/:ro$/i.test(rawEntry)) {
      entryPath = rawEntry.slice(0, -3);
      access = 'ro';
    }
    sharedEntries.push({ path: entryPath, access });
  }

  for (const share of sharedEntries) {
    if (!share || typeof share.path !== 'string' || !share.path.trim()) continue;
    if (Array.isArray(share.userIds) && share.userIds.length > 0) {
      if (!share.userIds.includes(userId)) continue;
    } else if (!isOwner) {
      continue;
    }
    const resolvedShare = path.resolve(share.path.trim());
    if (!fs.existsSync(resolvedShare)) continue;
    try {
      if (fs.lstatSync(resolvedShare).isSymbolicLink()) continue;
    } catch { continue; }
    const canonicalShare = canonicalizeConfiguredRoot(resolvedShare);
    const canonicalBlock = isProtectedSystemOrCredentialPath(canonicalShare, {
      ...policy,
      matchedRootPath: canonicalShare,
      allowOtherUserProfile: false
    });
    if (canonicalBlock.blocked) continue;
    roots.push({
      id: `share_${roots.length}`,
      label: share.label || path.basename(canonicalShare) || canonicalShare,
      path: resolvedShare,
      canonicalPath: canonicalShare,
      writable: share.access === 'rw' || share.writable === true,
      kind: 'shared'
    });
  }

  return roots;
}

export function authorizeFilePath(targetPath, userId, operation = 'read', policy = {}) {
  if (!ALL_FILE_OPERATIONS.has(operation)) {
    return { allowed: false, error: 'Unsupported file operation' };
  }
  if (typeof userId !== 'string' || !userId.trim()) {
    return { allowed: false, error: 'Authenticated user context is required' };
  }
  const syntax = validateRawFilePathSyntax(targetPath);
  if (!syntax.valid) {
    return { allowed: false, error: syntax.error };
  }

  const resolved = canonicalizeExistingPathParent(targetPath);
  const roots = resolveFileAccessRoots(userId, policy);

  // First check if path belongs to the authenticated user's private workspace
  const workspaceRoot = roots[0];
  const inWorkspace = isPathWithinRoot(workspaceRoot.canonicalPath, resolved) || isPathWithinRoot(workspaceRoot.path, resolved);

  if (inWorkspace) {
    const block = isProtectedSystemOrCredentialPath(resolved, {
      ...policy,
      matchedRootPath: workspaceRoot.canonicalPath,
      allowPrivateWorkspaceSegment: true,
      allowOtherUserProfile: true,
      allowDotSegments: false
    });
    if (block.blocked) {
      return { allowed: false, error: block.reason };
    }
    return {
      allowed: true,
      resolvedPath: resolved,
      matchedRoot: workspaceRoot,
      writable: true
    };
  }

  // Must match one of the permitted Windows user folders or explicitly shared folders
  const matchedRoot = roots.slice(1).find(root => isPathWithinRoot(root.canonicalPath, resolved) || isPathWithinRoot(root.path, resolved));
  if (!matchedRoot) {
    const baseStorageDir = canonicalizeConfiguredRoot(
      policy.storageRoot || process.env.YOURPC_STORAGE_ROOT || path.join(process.env.USERPROFILE || process.env.HOME || process.cwd(), '.yourpc', 'workspaces')
    );
    if (isPathWithinRoot(baseStorageDir, resolved)) {
      return {
        allowed: false,
        error: 'Access denied: Path is outside your private authorized workspace'
      };
    }
    const block = isProtectedSystemOrCredentialPath(resolved, policy);
    return {
      allowed: false,
      error: block.blocked
        ? block.reason
        : 'Access denied: path is outside your private workspace and permitted folders'
    };
  }

  const block = isProtectedSystemOrCredentialPath(resolved, {
    ...policy,
    matchedRootPath: matchedRoot.canonicalPath
  });
  if (block.blocked) {
    return { allowed: false, error: block.reason };
  }

  if (WRITE_OPERATIONS.has(operation) && !matchedRoot.writable) {
    return {
      allowed: false,
      error: `Write operation "${operation}" is denied: "${matchedRoot.label}" is read-only under the configured access policy`
    };
  }

  return {
    allowed: true,
    resolvedPath: resolved,
    matchedRoot,
    writable: matchedRoot.writable
  };
}

function canonicalizeExistingPathParent(targetPath) {
  const resolved = path.resolve(targetPath);
  const volumeRoot = path.parse(resolved).root;
  if (normalizePathCase(resolved) === normalizePathCase(volumeRoot)) {
    try { return fs.realpathSync.native(resolved); } catch { return resolved; }
  }
  const suffix = [path.basename(resolved)];
  let cursor = path.dirname(resolved);
  while (cursor !== path.dirname(cursor) && !fs.existsSync(cursor)) {
    suffix.unshift(path.basename(cursor));
    cursor = path.dirname(cursor);
  }
  let realParent = cursor;
  try { realParent = fs.realpathSync.native(cursor); } catch {}
  return path.resolve(realParent, ...suffix);
}

function canonicalizeConfiguredRoot(root) {
  const resolved = path.resolve(root);
  try { return fs.realpathSync.native(resolved); }
  catch { return canonicalizeExistingPathParent(resolved); }
}

export function sanitizeUserPath(targetPath, userId, allowedRoots = []) {
  if (typeof userId !== 'string' || !userId.trim()) {
    return { valid: false, error: 'User context is required for private workspace isolation' };
  }
  const syntax = validateRawFilePathSyntax(targetPath);
  if (!syntax.valid) return syntax;

  const userPrivateRoot = getUserPrivateWorkspaceRoot(userId);
  const combinedRoots = allowedRoots.length ? allowedRoots : [userPrivateRoot];
  const resolved = canonicalizeExistingPathParent(targetPath);
  const roots = combinedRoots.map(canonicalizeConfiguredRoot);

  const within = roots.some(base => isPathWithinRoot(base, resolved));

  if (!within) {
    return { valid: false, error: 'Access denied: Path is outside your private authorized workspace' };
  }

  const lower = resolved.toLowerCase();
  if (lower === 'c:\\windows' || lower.startsWith('c:\\windows\\') || lower === 'c:\\program files' || lower.startsWith('c:\\program files\\')) {
    return { valid: false, error: 'Protected Windows system folders are strictly prohibited' };
  }

  return { valid: true, resolvedPath: resolved, userRoot: canonicalizeConfiguredRoot(userPrivateRoot) };
}

export function sanitizePath(targetPath, allowedRoots = []) {
  const syntax = validateRawFilePathSyntax(targetPath);
  if (!syntax.valid) return syntax;
  const resolved = canonicalizeExistingPathParent(targetPath);
  const configuredRoots = (process.env.YOURPC_ALLOWED_ROOTS || '').split(';').map(value => value.trim()).filter(Boolean);
  const roots = (allowedRoots.length ? allowedRoots : (configuredRoots.length ? configuredRoots : [process.env.USERPROFILE || process.env.HOME || process.cwd()])).map(canonicalizeConfiguredRoot);
  const within = roots.some(base => isPathWithinRoot(base, resolved));
  if (!within) return { valid: false, error: 'Path is outside the configured Your PC access folders' };
  const lower = resolved.toLowerCase();
  if (lower === 'c:\\windows' || lower.startsWith('c:\\windows\\') || lower === 'c:\\program files' || lower.startsWith('c:\\program files\\')) {
    return { valid: false, error: 'Protected Windows and application folders are not accessible' };
  }
  return { valid: true, resolvedPath: resolved };
}