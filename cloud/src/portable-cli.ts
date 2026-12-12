import { randomUUID } from 'node:crypto';
import { readdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { loadConfig } from './config.js';
import { createBackup, verifyBackup } from './backup.js';
import { saveBackupStatus } from './backup-status.js';
import { exportPortable, restorePortable } from './portable-recovery.js';

const config = await loadConfig();
const [action, destination, selection, expectedInventory] = process.argv.slice(2);
const key = process.env.ATLAS_PORTABLE_KEY, sourcePassword = process.env.RESTIC_PASSWORD;
delete process.env.ATLAS_PORTABLE_KEY;
delete process.env.RESTIC_PASSWORD;
if (!key || !/^[0-9a-f]{64}$/u.test(key)) throw new Error('Expected the protected 256-bit recovery key');
const generation = /^atlas-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u;
const sourceDatabase = 'xenolinguist_atlas';
const status = path.join(config.root, 'config/atlas/portable-status.json');

async function record(directory: string, inventory: string, verifiedAt: string) {
  const temporary = status + '.' + randomUUID() + '.partial';
  const receipt = { version: 1, directory, inventory, verifiedAt, sourceDatabase };
  await writeFile(temporary, JSON.stringify(receipt) + '\n', { flag: 'wx', mode: 0o600 });
  await rename(temporary, status);
}

if (action === 'Export') {
  if (!sourcePassword) throw new Error('Missing local repository credential');
  const local = { password: sourcePassword };
  const backup = await createBackup(config, local);
  const verified = await verifyBackup(config, local, backup.snapshotId);
  if (verified.sourceDatabase !== sourceDatabase) throw new Error('Unexpected source database');
  await saveBackupStatus(config.root, verified);
  const copy = await exportPortable(config, local, backup.snapshotId, destination, key);
  await record(copy.directory, copy.receipt.inventory, copy.result.verifiedAt);
  console.log(JSON.stringify(copy, null, 2));
} else if (action === 'Verify' || action === 'RecoverOffline') {
  if (!generation.test(selection)) throw new Error('Select a published generation by its exact name');
  const names = (await readdir(destination, { withFileTypes: true })).filter(d => d.isDirectory() && generation.test(d.name));
  const matches = [];
  for (const entry of names) {
    const directory = path.join(destination, entry.name);
    const receipt = JSON.parse(await readFile(path.join(directory, 'receipt.json'), 'utf8'));
    if (receipt.inventory === expectedInventory) matches.push(directory);
  }
  if (matches.length !== 1) throw new Error('The current inventory must identify exactly one generation');
  const recorded = await readFile(status, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (recorded && JSON.parse(recorded).inventory !== expectedInventory)
    throw new Error('Inventory differs from this installation’s last verified receipt. Review the backup history offline.');
  const selected = path.join(destination, selection);
  const checked = await restorePortable(config, selected, matches[0], key, expectedInventory, sourceDatabase,
    undefined, action === 'RecoverOffline');
  if (selected === matches[0] && action === 'Verify') await record(selected, expectedInventory, checked.verifiedAt);
  console.log(JSON.stringify(checked, null, 2));
} else throw new Error('Unknown portable recovery action');
