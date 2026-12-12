import { lstat, open, readFile, realpath, rename } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

type Record = { version: 'atlas-backup-status-1'; lastVerifiedAt: string | null; snapshotId: string | null;
  lastAttemptAt: string; lastAttemptSucceeded: boolean; sourceDatabase: 'xenolinguist_atlas' };
async function record(root: string): Promise<Record | null> {
  const file = path.join(root, 'config/atlas/backup-status.json');
  try {
    const stat = await lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 65536 || await realpath(file) !== file) return null;
    const value = JSON.parse(await readFile(file, 'utf8'));
    return value.version === 'atlas-backup-status-1' && value.sourceDatabase === 'xenolinguist_atlas' ? value : null;
  } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof SyntaxError) return null; throw error; }
}
async function portableVerification(root: string): Promise<string | null> {
  try {
    const file = path.join(root, 'config/atlas/portable-status.json');
    if ((await lstat(file)).size > 4096 || await realpath(file) !== file) return null;
    const value = JSON.parse(await readFile(file, 'utf8'));
    if (value.version !== 1 || value.sourceDatabase !== 'xenolinguist_atlas' ||
        !Number.isFinite(Date.parse(value.verifiedAt)) || !/^[a-f0-9]{64}$/u.test(value.inventory) ||
        typeof value.directory !== 'string' || !/^[D-Z]:\\Xenolinguist-Recovery\\atlas-[a-f0-9-]{36}$/u.test(value.directory) ||
        path.parse(value.directory).root === path.parse(root).root) return null;
    const receipt = path.join(value.directory, 'receipt.json');
    if (await realpath(receipt) !== receipt || (await lstat(receipt)).size > 1024) return null;
    const existing = JSON.parse(await readFile(receipt, 'utf8'));
    if (existing.inventory !== value.inventory || existing.version !== 1) return null;
    const config = path.join(value.directory, 'repository/config');
    return await realpath(config) === config && (await lstat(config)).isFile() ? value.verifiedAt : null;
  } catch { return null; } // A removable disk can be offline.
}

export async function backupStatus(root: string) {
  const value = await record(root), verified = value?.lastVerifiedAt;
  const portableVerifiedAt = await portableVerification(root);
  return { lastVerifiedAt: verified ?? null, independent: !!portableVerifiedAt, portableVerifiedAt,
    stale: !verified || !Number.isFinite(Date.parse(verified)) || Date.now() - Date.parse(verified) > 7 * 86400000 ||
      (!!portableVerifiedAt && Date.now() - Date.parse(portableVerifiedAt) > 7 * 86400000),
    lastAttemptSucceeded: value?.lastAttemptSucceeded ?? null };
}
export async function saveBackupStatus(root: string, result?: { verifiedAt: string; snapshotId: string }) {
  const previous = await record(root), directory = path.join(root, 'config/atlas');
  if ((await lstat(directory)).isSymbolicLink() || await realpath(directory) !== directory) throw new Error('Invalid backup status directory');
  const value: Record = { version: 'atlas-backup-status-1', lastVerifiedAt: result?.verifiedAt ?? previous?.lastVerifiedAt ?? null,
    snapshotId: result?.snapshotId ?? previous?.snapshotId ?? null, lastAttemptAt: new Date().toISOString(), lastAttemptSucceeded: !!result, sourceDatabase: 'xenolinguist_atlas' };
  const temporary = path.join(directory, 'backup-status-' + randomUUID() + '.partial'), handle = await open(temporary, 'wx', 0o600);
  try { await handle.writeFile(JSON.stringify(value, null, 2)); await handle.sync(); } finally { await handle.close(); }
  await rename(temporary, path.join(directory, 'backup-status.json'));
}
