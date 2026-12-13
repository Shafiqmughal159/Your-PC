import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { sanitizeUserPath } from '../packages/security/src/index.js';

test('Multi-User File Security: Strict Account Workspace Isolation', () => {
  const userAhmed = 'user-ahmed-101';
  const userBilal = 'user-bilal-202';
  const userSarah = 'user-sarah-303';

  // Base directory for testing
  const baseDir = path.join(os.tmpdir(), 'yourpc-workspaces-tests');
  process.env.YOURPC_STORAGE_ROOT = baseDir;

  const ahmedRoot = path.join(baseDir, userAhmed);
  const bilalRoot = path.join(baseDir, userBilal);
  const sarahRoot = path.join(baseDir, userSarah);

  // 1. Ahmed can access his own folder
  const ahmedAccess = sanitizeUserPath(path.join(ahmedRoot, 'notes.txt'), userAhmed);
  assert.equal(ahmedAccess.valid, true, 'Ahmed can access his own file');

  // 2. Bilal CANNOT access Ahmed's folder
  const bilalSneakAhmed = sanitizeUserPath(path.join(ahmedRoot, 'private_report.pdf'), userBilal);
  assert.equal(bilalSneakAhmed.valid, false, 'Bilal cannot access Ahmed file');
  assert.match(bilalSneakAhmed.error, /outside your private authorized workspace/i);

  // 3. Sarah CANNOT access Bilal's folder
  const sarahSneakBilal = sanitizeUserPath(path.join(bilalRoot, 'tax_return.docx'), userSarah);
  assert.equal(sarahSneakBilal.valid, false, 'Sarah cannot access Bilal file');

  // 4. Traversal attacks (../) are rejected
  const traversalAttack = sanitizeUserPath(path.join(ahmedRoot, '..', userBilal, 'secret.key'), userAhmed);
  assert.equal(traversalAttack.valid, false, 'Directory traversal is rejected');

  // 5. System Windows paths are rejected even if user tries to pass them
  const sysPath = sanitizeUserPath('C:\\Windows\\System32\\cmd.exe', userAhmed);
  assert.equal(sysPath.valid, false, 'System paths are blocked');
});
