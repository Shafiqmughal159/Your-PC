import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';
import {
  listDirectory,
  readFileContent,
  writeFileContent,
  createDirectory,
  renameTarget,
  copyTarget,
  deleteTargetFile
} from '../apps/windows-agent/src/controller.js';

test('File Manager Complete Operations: per-user workspace CRUD and isolation', async () => {
  const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'yourpc-file-crud-'));
  const previousStorageRoot = process.env.YOURPC_STORAGE_ROOT;
  process.env.YOURPC_STORAGE_ROOT = sandbox;
  const userId = 'test-user-001';
  const otherUserId = 'test-user-002';

  try {
    // A blank initial path must resolve to this authenticated account's private workspace.
    const listing = await listDirectory('', userId);
    const workspace = listing.currentPath;
    assert.equal(path.basename(workspace), userId);
    assert.equal(path.dirname(workspace), await fs.realpath(sandbox));
    assert.deepEqual(listing.items, []);

    // 1. Create Directory
    const subFolder = path.join(workspace, 'subfolder');
    const mkRes = await createDirectory(subFolder, userId);
    assert.equal(mkRes.success, true);
    assert.equal(await fs.stat(subFolder).then(s => s.isDirectory()).catch(() => false), true);

    // 2. Write File (Upload)
    const testFile = path.join(subFolder, 'hello.txt');
    const payload = Buffer.from('Hello Your PC Remote System!').toString('base64');
    const wrRes = await writeFileContent(testFile, payload, userId);
    assert.equal(wrRes.success, true);
    assert.equal(wrRes.bytesWritten > 0, true);

    // Another account must not be able to preview this user's file.
    await assert.rejects(() => readFileContent(testFile, otherUserId), /outside.*workspace/i);

    // 3. Read File (Preview)
    const rdRes = await readFileContent(testFile, userId);
    assert.equal(rdRes.content, 'Hello Your PC Remote System!');

    // 4. Copy File
    const copiedFile = path.join(subFolder, 'hello_copy.txt');
    const cpRes = await copyTarget(testFile, copiedFile, userId);
    assert.equal(cpRes.success, true);
    assert.equal(await fs.stat(copiedFile).then(s => s.isFile()).catch(() => false), true);

    // 5. Rename / Move File
    const renamedFile = path.join(subFolder, 'hello_renamed.txt');
    const rnRes = await renameTarget(copiedFile, renamedFile, userId);
    assert.equal(rnRes.success, true);
    assert.equal(await fs.stat(renamedFile).then(s => s.isFile()).catch(() => false), true);
    assert.equal(await fs.stat(copiedFile).then(() => true).catch(() => false), false);

    // 6. Delete File with confirmation
    const delRes = await deleteTargetFile(renamedFile, true, userId);
    assert.equal(delRes.success, true);
    assert.equal(await fs.stat(renamedFile).then(() => true).catch(() => false), false);

    // 7. Cleanup remaining file & directory
    await deleteTargetFile(testFile, true, userId);
    await fs.rmdir(subFolder);
  } finally {
    if (previousStorageRoot === undefined) delete process.env.YOURPC_STORAGE_ROOT;
    else process.env.YOURPC_STORAGE_ROOT = previousStorageRoot;
    await fs.rm(sandbox, { recursive: true, force: true });
  }
});
