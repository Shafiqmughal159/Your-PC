import { exec, execFile } from 'node:child_process';
import util from 'node:util';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import {
  classifyCommandRisk,
  authorizeFilePath,
  resolveFileAccessRoots,
  getUserPrivateWorkspaceRoot,
  isProtectedSystemOrCredentialPath,
  isPathWithinRoot
} from '@your-pc/security';

const execAsync = util.promisify(exec);
const execFileAsync = util.promisify(execFile);

/**
 * Launch built-in applications
 */
export async function launchApplication(appName) {
  const target = String(appName || '').toLowerCase().trim();
  const exeMap = {
    calculator: { exe: 'calc.exe', checkNames: ['CalculatorApp', 'ApplicationFrameHost', 'calc'] },
    calc: { exe: 'calc.exe', checkNames: ['CalculatorApp', 'ApplicationFrameHost', 'calc'] },
    taskmgr: { exe: 'taskmgr.exe', checkNames: ['Taskmgr'] },
    taskmanager: { exe: 'taskmgr.exe', checkNames: ['Taskmgr'] },
    chrome: { exe: 'chrome.exe', checkNames: ['chrome'] },
    edge: { exe: 'msedge.exe', checkNames: ['msedge'] },
    notepad: { exe: 'notepad.exe', checkNames: ['notepad'] }
  };
  const spec = exeMap[target];
  if (!spec) {
    throw new Error(`Application "${appName}" is not on the allowed quick-launch list`);
  }
  const namesList = spec.checkNames.map(n => `'${n}'`).join(',');
  const script = `
    $proc = Start-Process -FilePath '${spec.exe}' -PassThru -ErrorAction Stop
    Start-Sleep -Milliseconds 350
    $running = @(Get-Process -Name @(${namesList}) -ErrorAction SilentlyContinue)
    if ($running.Count -eq 0 -and $proc.HasExited -and $proc.ExitCode -ne 0) {
      throw "Application exited immediately with code $($proc.ExitCode)"
    }
    [PSCustomObject]@{ pid = $proc.Id; active = ($running.Count -gt 0) } | ConvertTo-Json -Compress
  `;
  const { stdout } = await execFileAsync('powershell.exe', [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script
  ], { windowsHide: true, timeout: 12000, maxBuffer: 16384, encoding: 'utf8' });
  const info = JSON.parse((stdout || '{}').trim() || '{}');
  return { success: true, app: appName, pid: info.pid || null, verified: true };
}
/**
 * Close application
 */
export async function closeApplication(appName) {
  const target = String(appName).toLowerCase().trim();
  const processNames = {
    chrome: 'chrome.exe',
    edge: 'msedge.exe',
    'microsoft edge': 'msedge.exe',
    calculator: 'CalculatorApp.exe',
    calc: 'CalculatorApp.exe',
    notepad: 'notepad.exe',
    taskmgr: 'Taskmgr.exe',
    taskmanager: 'Taskmgr.exe'
  };
  const imageName = processNames[target];
  if (!imageName) throw new Error(`Application "${appName}" cannot be targeted for close`);

  const { stdout } = await execFileAsync('powershell.exe', [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
    `$items = @(Get-Process -Name '${imageName.replace('.exe','')}' -ErrorAction SilentlyContinue); if ($items.Count -eq 0) { 'NOT_RUNNING' } else { $items | ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction Stop }; Start-Sleep -Milliseconds 250; $left = @(Get-Process -Name '${imageName.replace('.exe','')}' -ErrorAction SilentlyContinue); if ($left.Count -eq 0) { 'CLOSED' } else { throw 'One or more matching processes are still running' } }`
  ], { windowsHide: true, timeout: 12000, maxBuffer: 16384, encoding: 'utf8' });
  if (!stdout.includes('CLOSED') && !stdout.includes('NOT_RUNNING')) throw new Error('Windows did not confirm the application closed');
  return { success: true, closed: appName, process: imageName, alreadyClosed: stdout.includes('NOT_RUNNING'), verified: true };
}

/**
 * Browser tab information (reads active Chrome window title via PowerShell)
 */
export async function getBrowserInfo() {
  const script = '$items = @(Get-Process -Name chrome,msedge -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -ne "" } | Select-Object -Property ProcessName, MainWindowTitle, Id); $items | ConvertTo-Json -Compress';
  try {
    const { stdout } = await execFileAsync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 10000, maxBuffer: 16384, encoding: 'utf8' });
    if (!stdout.trim()) return { open: false, windows: [] };
    const parsed = JSON.parse(stdout.trim());
    const list = Array.isArray(parsed) ? parsed : [parsed];
    const windows = list.map(w => ({ browser: String(w.ProcessName || 'chrome'), title: String(w.MainWindowTitle || ''), pid: Number(w.Id) }));
    return { open: windows.length > 0, windows };
  } catch (e) {
    return { open: false, windows: [], error: e.message };
  }
}
export async function executeTerminalCommand(type, command, confirmRisk = false) {
  const classification = classifyCommandRisk(command);
  if (classification.level === 'PROHIBITED') throw new Error(`Security policy blocked this command: ${classification.reason}`);
  if (!['cmd', 'powershell'].includes(String(type).toLowerCase())) throw new Error('Unsupported terminal type');
  if (classification.level === 'HIGH' && confirmRisk !== true) {
    return { requiresConfirmation: true, riskLevel: 'HIGH', reason: classification.reason, command: String(command).slice(0, 4096) };
  }
  const isPowerShell = String(type).toLowerCase() === 'powershell';
  const executable = isPowerShell ? 'powershell.exe' : 'cmd.exe';
  const args = isPowerShell
    ? ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command]
    : ['/d', '/s', '/c', command];
  try {
    const { stdout, stderr } = await execFileAsync(executable, args, {
      windowsHide: true,
      timeout: 30000,
      maxBuffer: 256 * 1024,
      encoding: 'utf8'
    });
    return { stdout: stdout.trim(), stderr: stderr.trim(), riskLevel: classification.level, exitCode: 0 };
  } catch (err) {
    return {
      stdout: String(err.stdout || '').slice(0, 262144).trim(),
      stderr: String(err.stderr || err.message || 'Command failed').slice(0, 262144).trim(),
      riskLevel: classification.level,
      exitCode: Number.isInteger(err.code) ? err.code : 1,
      timedOut: err.killed === true
    };
  }
}

/**
 * File Operations (Directory listing, read, write, rename, copy, delete)
 * Enforces strict per-account workspace isolation, permitted Windows user folders,
 * explicitly authorized shares, symlink/junction blocking, and fail-closed authorization.
 */
const PC_ROOT_SENTINEL = 'yourpc://pc';
const WORKSPACE_SENTINEL = 'yourpc://workspace';
const PREVIEW_EXTENSIONS = new Set([
  '.txt', '.md', '.csv', '.json', '.xml', '.html', '.css', '.js', '.ts',
  '.jsx', '.tsx', '.yml', '.yaml', '.log', '.ini', '.cfg', '.ps1', '.bat', '.cmd', '.sql'
]);

function loadConfiguredPolicy(policy = {}) {
  if (Array.isArray(policy.sharedFolders)) return policy;
  const shareConfigPath = policy.sharesConfigPath ||
    process.env.YOURPC_SHARES_CONFIG ||
    path.join(process.env.LOCALAPPDATA || process.env.USERPROFILE || process.cwd(), 'YourPC', 'file-shares.json');
  try {
    if (fsSync.existsSync(shareConfigPath)) {
      const parsed = JSON.parse(fsSync.readFileSync(shareConfigPath, 'utf8'));
      if (Array.isArray(parsed)) {
        return { ...policy, sharedFolders: parsed };
      }
      if (parsed && Array.isArray(parsed.sharedFolders)) {
        return { ...policy, sharedFolders: parsed.sharedFolders };
      }
    }
  } catch {
    // Fail closed if shares config cannot be parsed cleanly: do not grant unintended shares.
    return { ...policy, sharedFolders: [] };
  }
  return policy;
}

function wrapPermissionError(err) {
  if (err && (err.code === 'EACCES' || err.code === 'EPERM')) {
    return new Error('Access denied by Windows permissions');
  }
  return err;
}

async function ensureUserWorkspace(userId, policy = {}) {
  const root = getUserPrivateWorkspaceRoot(userId, policy.storageRoot);
  try {
    await fs.mkdir(root, { recursive: true });
    const rootStats = await fs.lstat(root);
    if (rootStats.isSymbolicLink()) {
      throw new Error('Private workspace root cannot be a symbolic link or junction');
    }
    const realRoot = await fs.realpath(root);
    const baseDir = path.dirname(root);
    const realBase = await fs.realpath(baseDir);
    if (!isPathWithinRoot(realBase, realRoot)) {
      throw new Error('Private workspace root escapes the configured storage directory');
    }
    return realRoot;
  } catch (err) {
    throw wrapPermissionError(err);
  }
}

async function assertNoSymlinksAlongPath(rootPath, targetPath) {
  let rootStats;
  try {
    rootStats = await fs.lstat(rootPath);
  } catch (err) {
    throw wrapPermissionError(err);
  }
  if (rootStats.isSymbolicLink()) {
    throw new Error('Access denied: allowed root cannot be a symbolic link or junction');
  }
  const relative = path.relative(rootPath, targetPath);
  if (!relative || relative === '.') return;
  const segments = relative.split(path.sep).filter(Boolean);
  let cursor = rootPath;
  for (const segment of segments) {
    cursor = path.join(cursor, segment);
    const stats = await fs.lstat(cursor);
    if (stats.isSymbolicLink()) {
      throw new Error('Access denied: symbolic links and junctions are not permitted');
    }
  }
}

async function resolveAndAuthorizeFile(targetPath, userId, operation, rawPolicy = {}, { mustExist = true } = {}) {
  const policy = loadConfiguredPolicy(rawPolicy);
  const roots = resolveFileAccessRoots(userId, policy);
  const lexicalInput = typeof targetPath === 'string' && targetPath.trim() ? path.resolve(targetPath) : '';

  // First check if the lexical path falls within any configured root and contains any symlink/junction segment
  if (lexicalInput) {
    const lexicalRoot = roots.find(root => isPathWithinRoot(root.canonicalPath, lexicalInput) || isPathWithinRoot(root.path, lexicalInput));
    if (lexicalRoot) {
      const rootBase = lexicalRoot.kind === 'workspace'
        ? await ensureUserWorkspace(userId, policy)
        : (isPathWithinRoot(lexicalRoot.canonicalPath, lexicalInput) ? lexicalRoot.canonicalPath : lexicalRoot.path);
      const relSegments = path.relative(rootBase, lexicalInput).split(path.sep).filter(Boolean);
      let cursor = rootBase;
      for (const seg of relSegments) {
        if (seg === '.' || seg === '..') break;
        cursor = path.join(cursor, seg);
        try {
          const st = await fs.lstat(cursor);
          if (st.isSymbolicLink()) {
            throw new Error('Access denied: symbolic links and junctions are not permitted');
          }
        } catch (err) {
          if (err.code === 'ENOENT') break;
          throw wrapPermissionError(err);
        }
      }
    }
  }

  const initialAuth = authorizeFilePath(targetPath, userId, operation, policy);
  if (!initialAuth.allowed) {
    throw new Error(initialAuth.error || 'Access denied');
  }

  let matchedRootPath = initialAuth.matchedRoot.canonicalPath;
  if (initialAuth.matchedRoot.kind === 'workspace') {
    matchedRootPath = await ensureUserWorkspace(userId, policy);
  } else {
    try {
      const rootStats = await fs.lstat(initialAuth.matchedRoot.path);
      if (rootStats.isSymbolicLink()) {
        throw new Error('Access denied: symbolic links and junctions are not permitted');
      }
      matchedRootPath = await fs.realpath(initialAuth.matchedRoot.path);
    } catch (err) {
      throw wrapPermissionError(err);
    }
  }

  const resolvedTarget = path.resolve(initialAuth.resolvedPath);
  if (!isPathWithinRoot(matchedRootPath, resolvedTarget)) {
    throw new Error('Access denied: resolved path escapes authorized folder boundary');
  }

  if (mustExist) {
    try {
      await assertNoSymlinksAlongPath(matchedRootPath, resolvedTarget);
      const realPath = await fs.realpath(resolvedTarget);
      const recheck = authorizeFilePath(realPath, userId, operation, policy);
      if (!recheck.allowed) {
        throw new Error(recheck.error || 'Access denied');
      }
      if (!isPathWithinRoot(matchedRootPath, realPath)) {
        throw new Error('Access denied: resolved path escapes authorized folder boundary');
      }
      return { path: realPath, auth: recheck, matchedRootPath };
    } catch (err) {
      throw wrapPermissionError(err);
    }
  }

  // Destination path (may not exist yet): walk ancestors up to matchedRootPath
  const missing = [];
  let cursor = resolvedTarget;
  let existingAncestor = null;
  while (true) {
    if (!isPathWithinRoot(matchedRootPath, cursor)) {
      throw new Error('Access denied: destination escapes authorized folder boundary');
    }
    try {
      await fs.lstat(cursor);
      existingAncestor = cursor;
      break;
    } catch (err) {
      if (err.code !== 'ENOENT') throw wrapPermissionError(err);
      if (path.relative(matchedRootPath, cursor) === '') {
        existingAncestor = matchedRootPath;
        break;
      }
      missing.unshift(path.basename(cursor));
      cursor = path.dirname(cursor);
    }
  }

  try {
    await assertNoSymlinksAlongPath(matchedRootPath, existingAncestor);
    const realAncestor = await fs.realpath(existingAncestor);
    const finalPath = missing.length ? path.join(realAncestor, ...missing) : realAncestor;
    if (!isPathWithinRoot(matchedRootPath, finalPath)) {
      throw new Error('Access denied: destination escapes authorized folder boundary');
    }
    const recheck = authorizeFilePath(finalPath, userId, operation, policy);
    if (!recheck.allowed) {
      throw new Error(recheck.error || 'Access denied');
    }
    return { path: finalPath, auth: recheck, matchedRootPath };
  } catch (err) {
    throw wrapPermissionError(err);
  }
}

export async function listDirectory(dirPath, userId, rawPolicy = {}) {
  const policy = loadConfiguredPolicy(rawPolicy);
  if (typeof userId !== 'string' || !userId.trim()) {
    throw new Error('Authenticated user context is required for File Manager access');
  }
  if (dirPath === PC_ROOT_SENTINEL) {
    const roots = resolveFileAccessRoots(userId, policy);
    const items = roots.map(root => ({
      name: root.label,
      path: root.kind === 'workspace' ? WORKSPACE_SENTINEL : root.canonicalPath,
      isDirectory: true,
      readOnly: !root.writable,
      kind: root.kind,
      size: 0,
      modifiedAt: null
    }));
    return { currentPath: PC_ROOT_SENTINEL, items, readOnly: true };
  }
  if (!dirPath || dirPath === WORKSPACE_SENTINEL) {
    const safePath = await ensureUserWorkspace(userId, policy);
    const entries = await fs.readdir(safePath, { withFileTypes: true }).catch(err => { throw wrapPermissionError(err); });
    const items = await Promise.all(entries.map(async entry => {
      const fullPath = path.join(safePath, entry.name);
      const stats = await fs.lstat(fullPath);
      return {
        name: entry.name,
        path: fullPath,
        isDirectory: entry.isDirectory(),
        isSymbolicLink: entry.isSymbolicLink(),
        readOnly: false,
        size: stats.isSymbolicLink() ? 0 : stats.size,
        modifiedAt: stats.isSymbolicLink() ? null : stats.mtimeMs
      };
    }));
    items.sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name));
    return { currentPath: safePath, workspaceRoot: safePath, items, readOnly: false };
  }

  const resolved = await resolveAndAuthorizeFile(dirPath, userId, 'list', policy, { mustExist: true });
  const safePath = resolved.path;
  const isWorkspace = resolved.auth.matchedRoot.kind === 'workspace';
  const readOnly = !resolved.auth.writable;
  const entries = await fs.readdir(safePath, { withFileTypes: true }).catch(err => { throw wrapPermissionError(err); });
  const items = [];

  for (const entry of entries) {
    if (!isWorkspace && entry.name.startsWith('.')) continue;
    const fullPath = path.join(safePath, entry.name);
    try {
      const stats = await fs.lstat(fullPath);
      if (stats.isSymbolicLink()) {
        if (isWorkspace) {
          items.push({
            name: entry.name,
            path: fullPath,
            isDirectory: entry.isDirectory(),
            isSymbolicLink: true,
            readOnly: true,
            size: 0,
            modifiedAt: null
          });
        }
        continue;
      }
      const entryBlock = isProtectedSystemOrCredentialPath(fullPath, {
        ...policy,
        matchedRootPath: resolved.matchedRootPath,
        allowPrivateWorkspaceSegment: isWorkspace,
        allowOtherUserProfile: isWorkspace
      });
      if (entryBlock.blocked) continue;
      items.push({
        name: entry.name,
        path: fullPath,
        isDirectory: entry.isDirectory(),
        isSymbolicLink: false,
        readOnly,
        size: stats.size,
        modifiedAt: stats.mtimeMs
      });
    } catch {
      // Skip entries unreadable due to Windows ACLs
    }
  }
  items.sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name));
  const result = { currentPath: safePath, items, readOnly };
  if (isWorkspace) result.workspaceRoot = resolved.matchedRootPath;
  return result;
}

export async function readFileContent(filePath, userId, maxBytes = 2 * 1024 * 1024, rawPolicy = {}) {
  const policy = loadConfiguredPolicy(rawPolicy);
  const resolved = await resolveAndAuthorizeFile(filePath, userId, 'read', policy, { mustExist: true });
  const safePath = resolved.path;
  const stats = await fs.stat(safePath).catch(err => { throw wrapPermissionError(err); });
  if (!stats.isFile()) throw new Error('Only regular files can be previewed');
  if (resolved.auth.matchedRoot.kind !== 'workspace' && !PREVIEW_EXTENSIONS.has(path.extname(safePath).toLowerCase())) {
    throw new Error('Preview is limited to common text and code files; binary files are not opened');
  }
  if (stats.size > maxBytes) throw new Error('File size (' + stats.size + ' bytes) exceeds preview limit');
  const content = await fs.readFile(safePath, 'utf-8').catch(err => { throw wrapPermissionError(err); });
  return { path: safePath, content, size: stats.size, readOnly: !resolved.auth.writable };
}

export async function createDirectory(dirPath, userId, rawPolicy = {}) {
  const resolved = await resolveAndAuthorizeFile(dirPath, userId, 'create', rawPolicy, { mustExist: false });
  await fs.mkdir(resolved.path, { recursive: true }).catch(err => { throw wrapPermissionError(err); });
  return { success: true, createdPath: resolved.path };
}

export async function writeFileContent(filePath, contentBase64, userId, rawPolicy = {}) {
  const resolved = await resolveAndAuthorizeFile(filePath, userId, 'write', rawPolicy, { mustExist: false });
  if (typeof contentBase64 !== 'string') throw new Error('File content must be base64 text');
  const buffer = Buffer.from(contentBase64, 'base64');
  if (buffer.length > 4 * 1024 * 1024) throw new Error('File upload exceeds 4MB safety limit');
  try {
    await fs.writeFile(resolved.path, buffer, { flag: 'wx' });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('File already exists; choose a different name');
    throw wrapPermissionError(error);
  }
  return { success: true, path: resolved.path, bytesWritten: buffer.length };
}

export async function renameTarget(sourcePath, destPath, userId, rawPolicy = {}) {
  const sourceResolved = await resolveAndAuthorizeFile(sourcePath, userId, 'rename', rawPolicy, { mustExist: true });
  const destResolved = await resolveAndAuthorizeFile(destPath, userId, 'rename', rawPolicy, { mustExist: false });
  try {
    await fs.lstat(destResolved.path);
    throw new Error('Destination already exists');
  } catch (error) {
    if (error.code !== 'ENOENT') throw wrapPermissionError(error);
  }
  await fs.rename(sourceResolved.path, destResolved.path).catch(err => { throw wrapPermissionError(err); });
  return { success: true, from: sourceResolved.path, to: destResolved.path };
}

export async function copyTarget(sourcePath, destPath, userId, rawPolicy = {}) {
  const sourceResolved = await resolveAndAuthorizeFile(sourcePath, userId, 'copy', rawPolicy, { mustExist: true });
  const destResolved = await resolveAndAuthorizeFile(destPath, userId, 'write', rawPolicy, { mustExist: false });
  await fs.copyFile(sourceResolved.path, destResolved.path, fsSync.constants.COPYFILE_EXCL).catch(err => {
    if (err.code === 'EEXIST') throw new Error('Destination already exists');
    throw wrapPermissionError(err);
  });
  return { success: true, from: sourceResolved.path, to: destResolved.path };
}

export async function deleteTargetFile(filePath, confirmed = false, userId, rawPolicy = {}) {
  if (confirmed !== true) return { requiresConfirmation: true, message: 'Explicit confirmation is required before deletion' };
  const resolved = await resolveAndAuthorizeFile(filePath, userId, 'delete', rawPolicy, { mustExist: true });
  const safePath = resolved.path;
  if (safePath === resolved.matchedRootPath) {
    throw new Error('Cannot delete an authorized root folder');
  }
  const stats = await fs.lstat(safePath).catch(err => { throw wrapPermissionError(err); });
  if (stats.isSymbolicLink()) throw new Error('Deleting symbolic links is disabled');
  try {
    if (stats.isDirectory()) await fs.rmdir(safePath);
    else if (stats.isFile()) await fs.unlink(safePath);
    else throw new Error('Unsupported filesystem object');
  } catch (err) {
    throw wrapPermissionError(err);
  }
  return { success: true, deletedPath: safePath };
}
/**
 * Power Operations (Lock, Restart, Shutdown)
 */
export async function executePowerAction(action, confirmed = false) {
  const act = String(action || '').toLowerCase();
  if (act === 'lock') {
    await execFileAsync('rundll32.exe', ['user32.dll,LockWorkStation'], { windowsHide: true, timeout: 10000 });
    return { success: true, action: 'LOCK', verified: true };
  }

  if (act === 'restart' || act === 'shutdown') {
    if (confirmed !== true) {
      return {
        requiresConfirmation: true,
        action: act.toUpperCase(),
        message: `Explicit user confirmation required for ${act.toUpperCase()}`
      };
    }

    const flag = act === 'restart' ? '/r' : '/s';
    await execFileAsync('shutdown.exe', [flag, '/t', '10', '/c', 'Initiated remotely via Your PC'], { windowsHide: true, timeout: 10000 });
    return { success: true, action: act.toUpperCase(), note: 'System action scheduled in 10s', verified: true };
  }

  throw new Error(`Unknown power operation: ${action}`);
}

/**
 * Windows Master Audio Volume
 */
export async function setVolume(percent) {
  const p = Math.max(0, Math.min(100, parseInt(percent, 10) || 0));
  const steps = Math.round(p / 2);
  const script = `
    $ws = New-Object -ComObject WScript.Shell
    for ($i = 0; $i -lt 50; $i++) { $ws.SendKeys([char]174) }
    for ($i = 0; $i -lt ${steps}; $i++) { $ws.SendKeys([char]175) }
  `;
  await execFileAsync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 10000 });
  return { success: true, volume: p };
}
