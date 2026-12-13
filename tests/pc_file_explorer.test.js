import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import {
  listDirectory,
  readFileContent,
  createDirectory,
  writeFileContent,
  renameTarget,
  copyTarget,
  deleteTargetFile
} from '../apps/windows-agent/src/controller.js';

async function setupMultiProfileSandbox() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'yourpc-phaseb-'));
  const storageRoot = path.join(root, 'workspaces');
  const usersDir = path.join(root, 'Users');
  const currentUserProfile = path.join(usersDir, 'CurrentWinUser');
  const otherUserProfile = path.join(usersDir, 'OtherWinUser');
  const sharedRo = path.join(root, 'SharedReadOnly');
  const sharedRw = path.join(root, 'SharedReadWrite');
  const outsideSecretDir = path.join(root, 'OutsideSecret');

  for (const folder of ['Documents', 'Desktop', 'Downloads', 'Pictures']) {
    await fs.mkdir(path.join(currentUserProfile, folder), { recursive: true });
    await fs.writeFile(path.join(currentUserProfile, folder, `${folder.toLowerCase()}-note.txt`), `Hello from ${folder}`, 'utf8');
    await fs.mkdir(path.join(otherUserProfile, folder), { recursive: true });
    await fs.writeFile(path.join(otherUserProfile, folder, 'private.txt'), `Secret ${folder}`, 'utf8');
  }
  await fs.mkdir(path.join(currentUserProfile, 'AppData', 'Roaming'), { recursive: true });
  await fs.writeFile(path.join(currentUserProfile, 'AppData', 'Roaming', 'secret.txt'), 'appdata', 'utf8');

  await fs.mkdir(sharedRo, { recursive: true });
  await fs.writeFile(path.join(sharedRo, 'readme.txt'), 'Shared RO content', 'utf8');
  await fs.writeFile(path.join(sharedRo, 'secret.key'), 'PRIVATE-KEY-DATA', 'utf8');
  await fs.writeFile(path.join(sharedRo, '.env'), 'SECRET=123', 'utf8');

  await fs.mkdir(sharedRw, { recursive: true });
  await fs.writeFile(path.join(sharedRw, 'collab.txt'), 'Shared RW content', 'utf8');

  await fs.mkdir(outsideSecretDir, { recursive: true });
  await fs.writeFile(path.join(outsideSecretDir, 'leak.txt'), 'OUTSIDE_SECRET', 'utf8');

  return { root, storageRoot, currentUserProfile, otherUserProfile, sharedRo, sharedRw, outsideSecretDir };
}

test('Phase B: PC root exposes only private workspace, permitted Windows user folders, and explicit shares (no raw C:\\ drives)', async () => {
  const fx = await setupMultiProfileSandbox();
  try {
    const policy = {
      storageRoot: fx.storageRoot,
      windowsUserProfile: fx.currentUserProfile,
      ownerUserId: 'owner-user',
      sharedFolders: [
        { path: fx.sharedRo, access: 'ro', label: 'Shared Docs' },
        { path: fx.sharedRw, access: 'rw', label: 'Shared RW' }
      ]
    };

    const listing = await listDirectory('yourpc://pc', 'owner-user', policy);
    assert.equal(listing.readOnly, true);
    assert.ok(listing.items.some(i => i.path === 'yourpc://workspace' && i.readOnly === false));
    for (const folder of ['Documents', 'Desktop', 'Downloads', 'Pictures']) {
      assert.ok(listing.items.some(i => i.name === folder && i.readOnly === true), `Expected ${folder} in root listing`);
    }
    assert.ok(listing.items.some(i => i.name === 'Shared Docs' && i.readOnly === true));
    assert.ok(listing.items.some(i => i.name === 'Shared RW' && i.readOnly === false));
    assert.equal(listing.items.some(i => i.isDrive), false, 'Raw drive roots must not be exposed');
  } finally {
    await fs.rm(fx.root, { recursive: true, force: true });
  }
});

test('Phase B: Current user Documents, Desktop, Downloads, Pictures, and explicitly shared folders obey access policy', async () => {
  const fx = await setupMultiProfileSandbox();
  try {
    const policy = {
      storageRoot: fx.storageRoot,
      windowsUserProfile: fx.currentUserProfile,
      ownerUserId: 'owner-user',
      sharedFolders: [
        { path: fx.sharedRo, access: 'ro' },
        { path: fx.sharedRw, access: 'rw' }
      ]
    };

    for (const folder of ['Documents', 'Desktop', 'Downloads', 'Pictures']) {
      const folderPath = path.join(fx.currentUserProfile, folder);
      const list = await listDirectory(folderPath, 'owner-user', policy);
      assert.equal(list.readOnly, true);
      const filePath = path.join(folderPath, `${folder.toLowerCase()}-note.txt`);
      const preview = await readFileContent(filePath, 'owner-user', 1024 * 1024, policy);
      assert.equal(preview.content, `Hello from ${folder}`);
      assert.equal(preview.readOnly, true);

      // Unauthorized write/create/rename/delete on read-only user folders must be denied
      await assert.rejects(() => writeFileContent(path.join(folderPath, 'evil.txt'), Buffer.from('x').toString('base64'), 'owner-user', policy), /read-only|denied/i);
      await assert.rejects(() => createDirectory(path.join(folderPath, 'newdir'), 'owner-user', policy), /read-only|denied/i);
      await assert.rejects(() => renameTarget(filePath, path.join(folderPath, 'moved.txt'), 'owner-user', policy), /read-only|denied/i);
      await assert.rejects(() => copyTarget(filePath, path.join(folderPath, 'copy.txt'), 'owner-user', policy), /read-only|denied/i);
      await assert.rejects(() => deleteTargetFile(filePath, true, 'owner-user', policy), /read-only|denied/i);
    }

    // Explicitly shared RO folder: readable, not writable
    const roRead = await readFileContent(path.join(fx.sharedRo, 'readme.txt'), 'owner-user', 1024 * 1024, policy);
    assert.equal(roRead.content, 'Shared RO content');
    await assert.rejects(() => writeFileContent(path.join(fx.sharedRo, 'bad.txt'), Buffer.from('x').toString('base64'), 'owner-user', policy), /read-only|denied/i);

    // Explicitly shared RW folder: readable and writable
    const rwNew = path.join(fx.sharedRw, 'created.txt');
    const wr = await writeFileContent(rwNew, Buffer.from('ok').toString('base64'), 'owner-user', policy);
    assert.equal(wr.success, true);
    const del = await deleteTargetFile(rwNew, true, 'owner-user', policy);
    assert.equal(del.success, true);

    // Unshared folder outside policy is denied
    await assert.rejects(() => listDirectory(fx.outsideSecretDir, 'owner-user', policy), /outside|denied/i);
    await assert.rejects(() => readFileContent(path.join(fx.outsideSecretDir, 'leak.txt'), 'owner-user', 1024 * 1024, policy), /outside|denied/i);
  } finally {
    await fs.rm(fx.root, { recursive: true, force: true });
  }
});

test('Phase B: Other Windows users folders, Windows dir, Program Files, credential files, and path traversal are blocked', async () => {
  const fx = await setupMultiProfileSandbox();
  try {
    const policy = {
      storageRoot: fx.storageRoot,
      windowsUserProfile: fx.currentUserProfile,
      ownerUserId: 'owner-user',
      sharedFolders: [{ path: fx.sharedRo, access: 'ro' }]
    };

    // Other Windows user's Documents, Desktop, Downloads
    for (const folder of ['Documents', 'Desktop', 'Downloads']) {
      const otherDir = path.join(fx.otherUserProfile, folder);
      const otherFile = path.join(otherDir, 'private.txt');
      await assert.rejects(() => listDirectory(otherDir, 'owner-user', policy), /other Windows users|outside|denied/i);
      await assert.rejects(() => readFileContent(otherFile, 'owner-user', 1024 * 1024, policy), /other Windows users|outside|denied/i);
      await assert.rejects(() => writeFileContent(path.join(otherDir, 'x.txt'), Buffer.from('x').toString('base64'), 'owner-user', policy), /other Windows users|outside|denied/i);
      await assert.rejects(() => deleteTargetFile(otherFile, true, 'owner-user', policy), /other Windows users|outside|denied/i);
    }

    // Protected Windows & application directories & drive roots
    if (process.platform === 'win32') {
      await assert.rejects(() => listDirectory('C:\\', 'owner-user', policy), /drive-root|denied/i);
      await assert.rejects(() => listDirectory('C:\\Windows', 'owner-user', policy), /Protected Windows|denied/i);
      await assert.rejects(() => readFileContent('C:\\Windows\\win.ini', 'owner-user', 1024 * 1024, policy), /Protected Windows|denied/i);
      await assert.rejects(() => listDirectory('C:\\Program Files', 'owner-user', policy), /Protected Windows|denied/i);
      await assert.rejects(() => listDirectory('C:\\PROGRA~1', 'owner-user', policy), /Protected Windows|denied/i);
    }

    // Credential files inside shared folder are blocked and hidden from listing
    const sharedList = await listDirectory(fx.sharedRo, 'owner-user', policy);
    assert.equal(sharedList.items.some(i => i.name === 'secret.key' || i.name === '.env'), false);
    await assert.rejects(() => readFileContent(path.join(fx.sharedRo, 'secret.key'), 'owner-user', 1024 * 1024, policy), /Credential|protected|blocked/i);
    await assert.rejects(() => readFileContent(path.join(fx.sharedRo, '.env'), 'owner-user', 1024 * 1024, policy), /blocked|protected/i);

    // Path traversal, UNC, ADS, drive-relative bypass attempts
    await assert.rejects(() => listDirectory(path.join(fx.currentUserProfile, 'Documents', '..', '..', 'OtherWinUser', 'Documents'), 'owner-user', policy), /other Windows users|outside|denied/i);
    await assert.rejects(() => listDirectory('\\\\server\\share', 'owner-user', policy), /UNC|not permitted/i);
    await assert.rejects(() => readFileContent(path.join(fx.sharedRo, 'readme.txt:hidden:$DATA'), 'owner-user', 1024 * 1024, policy), /Alternate data streams|colons|not permitted/i);
    await assert.rejects(() => listDirectory('C:relative', 'owner-user', policy), /Drive-relative|not permitted/i);
  } finally {
    await fs.rm(fx.root, { recursive: true, force: true });
  }
});

test('Phase B: Symlink and Windows NTFS junction escapes are blocked', { skip: process.platform !== 'win32' }, async () => {
  const fx = await setupMultiProfileSandbox();
  try {
    const policy = {
      storageRoot: fx.storageRoot,
      windowsUserProfile: fx.currentUserProfile,
      ownerUserId: 'owner-user',
      sharedFolders: [{ path: fx.sharedRw, access: 'rw' }]
    };

    // Ensure workspace exists and create a junction inside workspace pointing outside
    const wsList = await listDirectory('yourpc://workspace', 'owner-user', policy);
    const juncInWs = path.join(wsList.currentPath, 'escape-junc');
    execFileSync('cmd.exe', ['/c', 'mklink', '/J', juncInWs, fx.outsideSecretDir], { windowsHide: true });

    // Junction inside shared RW folder pointing to other user's Documents
    const juncInShare = path.join(fx.sharedRw, 'other-user-junc');
    execFileSync('cmd.exe', ['/c', 'mklink', '/J', juncInShare, path.join(fx.otherUserProfile, 'Documents')], { windowsHide: true });

    await assert.rejects(() => listDirectory(juncInWs, 'owner-user', policy), /symbolic links and junctions|not permitted/i);
    await assert.rejects(() => readFileContent(path.join(juncInWs, 'leak.txt'), 'owner-user', 1024 * 1024, policy), /symbolic links and junctions|not permitted/i);
    await assert.rejects(() => writeFileContent(path.join(juncInWs, 'pwn.txt'), Buffer.from('pwn').toString('base64'), 'owner-user', policy), /symbolic links and junctions|not permitted/i);
    await assert.rejects(() => listDirectory(juncInShare, 'owner-user', policy), /symbolic links and junctions|not permitted/i);
    await assert.rejects(() => readFileContent(path.join(juncInShare, 'private.txt'), 'owner-user', 1024 * 1024, policy), /symbolic links and junctions|not permitted/i);
  } finally {
    await fs.rm(fx.root, { recursive: true, force: true });
  }
});

test('Phase B: Authenticated user switching enforces strict per-user workspace and share isolation', async () => {
  const fx = await setupMultiProfileSandbox();
  try {
    const policy = {
      storageRoot: fx.storageRoot,
      windowsUserProfile: fx.currentUserProfile,
      ownerUserId: 'user-alpha',
      sharedFolders: [
        { path: fx.sharedRo, access: 'ro', userIds: ['user-alpha'] },
        { path: fx.sharedRw, access: 'rw', userIds: ['user-beta'] }
      ]
    };

    // User Alpha writes a private file in Alpha's workspace
    const alphaWs = (await listDirectory('yourpc://workspace', 'user-alpha', policy)).currentPath;
    const alphaSecret = path.join(alphaWs, 'alpha-only.txt');
    await writeFileContent(alphaSecret, Buffer.from('Alpha Secret').toString('base64'), 'user-alpha', policy);

    // User Beta logs in (authenticated user switching)
    const betaRoot = await listDirectory('yourpc://pc', 'user-beta', policy);
    assert.equal(betaRoot.items.some(i => i.name === 'Documents'), false, 'Non-owner account must not see owner Windows folders');
    assert.equal(betaRoot.items.some(i => i.path === fx.sharedRo), false, 'User Beta must not see Alpha-only share');

    // User Beta CANNOT read, rename, copy, or delete User Alpha's private file
    await assert.rejects(() => readFileContent(alphaSecret, 'user-beta', 1024 * 1024, policy), /outside|denied/i);
    await assert.rejects(() => deleteTargetFile(alphaSecret, true, 'user-beta', policy), /outside|denied/i);
    await assert.rejects(() => renameTarget(alphaSecret, path.join(alphaWs, 'stolen.txt'), 'user-beta', policy), /outside|denied/i);

    // User Beta CAN access Beta's own workspace and Beta's share
    const betaWs = (await listDirectory('yourpc://workspace', 'user-beta', policy)).currentPath;
    assert.notEqual(betaWs, alphaWs);
    await writeFileContent(path.join(fx.sharedRw, 'beta.txt'), Buffer.from('Beta ok').toString('base64'), 'user-beta', policy);
  } finally {
    await fs.rm(fx.root, { recursive: true, force: true });
  }
});
