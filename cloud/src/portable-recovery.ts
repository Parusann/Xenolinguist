import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { AtlasConfig } from './config.js';
import { RecoveryTools, verifyBackup, type BackupOptions } from './backup.js';
import { atlasPool } from './db.js';
import { Datasets } from './datasets.js';
import { ObjectStore } from './objects.js';
import { AtlasWorker } from './worker/runner.js';

const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const receiptSchema = z.strictObject({ version: z.literal(1), snapshot: digest, inventory: digest });
const catalogSchema = z.strictObject({
  snapshot: digest, cluster: z.string().regex(/^[0-9]+$/u), database: z.string(),
  observedAt: z.iso.datetime(), datasets: z.array(z.strictObject({ id: z.uuid(), owner_id: z.uuid() })),
});
type Receipt = z.infer<typeof receiptSchema>;
type Catalog = z.infer<typeof catalogSchema>;

async function checkDirectory(directory: string) {
  if (await realpath(directory) !== directory || !(await lstat(directory)).isDirectory())
    throw new Error('Use a real, absolute recovery directory');
}

async function inventory(config: AtlasConfig, snapshot: string) {
  const pool = atlasPool(config.adminDatabaseUrl!, 1);
  try {
    // A single statement supplies the allow-list and timestamp from the same database snapshot.
    const row = (await pool.query(`SELECT current_database() AS database, system_identifier::text AS cluster,
      statement_timestamp() AS observed, coalesce((SELECT json_agg(d ORDER BY id)
      FROM (SELECT id,owner_id FROM atlas.datasets) d), '[]'::json) AS datasets FROM pg_control_system()`)).rows[0];
    return catalogSchema.parse({ database: row.database, cluster: row.cluster, observedAt: row.observed.toISOString(),
      snapshot, datasets: row.datasets });
  } finally { await pool.end(); }
}

async function readCatalog(config: AtlasConfig, location: string, password: string, receipt: Receipt) {
  const tools = new RecoveryTools(config, { password, portableRepository: path.join(location, 'repository') });
  await tools.ready();
  const raw = await tools.command(['dump', receipt.inventory, '/atlas-current.json']);
  const catalog = catalogSchema.parse(JSON.parse(raw));
  if (catalog.snapshot !== receipt.snapshot) throw new Error('Inventory belongs to a different snapshot');
  return catalog;
}

async function receiptAt(directory: string) {
  await checkDirectory(directory);
  const file = path.join(directory, 'receipt.json');
  if (await realpath(file) !== file || (await lstat(file)).size > 1024) throw new Error('Invalid portable receipt');
  return receiptSchema.parse(JSON.parse(await readFile(file, 'utf8')));
}

// Only called inside an isolated restore. Remove data and stale login capabilities before starting any listener.
async function reconcile(restored: AtlasConfig, catalog: Catalog) {
  const url = new URL(restored.adminDatabaseUrl!);
  if (!/^\/xeno_atlas_restore_[a-f0-9]{12}$/u.test(url.pathname)) throw new Error('Expected a quarantine database');
  const admin = atlasPool(url.toString(), 1), app = atlasPool(restored.databaseUrl, 1), worker = atlasPool(restored.workerDatabaseUrl, 1);
  const store = new ObjectStore(restored.objects);
  const datasets = new Datasets(app, store), cleaner = new AtlasWorker(worker, store);
  try {
    await admin.query('TRUNCATE auth.session, auth.verification, auth.desktop_tokens, auth.desktop_grants');
    const allowed = new Set(catalog.datasets.map(d => d.owner_id + '/' + d.id));
    const original = (await admin.query('SELECT id,owner_id FROM atlas.datasets')).rows;
    let removed = 0;
    for (const row of original) {
      if (allowed.has(row.owner_id + '/' + row.id)) continue;
      await datasets.remove(row.owner_id, row.id);
      removed++;
    }
    // Retaining a dataset does not establish that the owner still permits its use.
    // The inventory lists owners and datasets only. Reopen with every permission off.
    const reset = await admin.query(`UPDATE atlas.consents SET allow_comparison=false,
      allow_publication=false,allow_training=false,updated_at=now()
      WHERE allow_comparison OR allow_publication OR allow_training`);
    const enabled = await admin.query(`SELECT 1 FROM atlas.consents
      WHERE allow_comparison OR allow_publication OR allow_training LIMIT 1`);
    if (enabled.rowCount) throw new Error('Restored consent remains enabled');
    while (await cleaner.cleanupPending()) { /* Drain the bounded cleanup batches offline. */ }
    const pending = await admin.query('SELECT 1 FROM atlas.object_gc LIMIT 1');
    const objects = (await admin.query('SELECT id,sha256,bytes FROM atlas.objects')).rows;
    if (pending.rowCount || (await store.inventory()).length !== objects.length) throw new Error('Incomplete deletion reconciliation');
    for (const object of objects) await store.read(object.id, object);
    return { removedDatasets: removed, disabledConsents: reset.rowCount, retainedObjects: objects.length,
      inventoryAsOf: catalog.observedAt };
  } finally { await Promise.all([admin.end(), app.end(), worker.end()]); }
}

async function checkGeneration(config: AtlasConfig, directory: string, password: string, receipt: Receipt, current: Catalog,
  inspect?: (restored: AtlasConfig) => Promise<void>, retainOffline = false) {
  let reconciliation: Awaited<ReturnType<typeof reconcile>> | undefined;
  const restored = await verifyBackup(config, { password, portableRepository: path.join(directory, 'repository') }, receipt.snapshot,
    async isolated => {
      reconciliation = await reconcile(isolated, current);
      await inspect?.(isolated);
    }, retainOffline);
  if (!reconciliation) throw new Error('Missing offline recovery review');
  return { ...restored, reconciliation };
}

export async function exportPortable(config: AtlasConfig, source: BackupOptions, snapshot: string, destination: string, password: string) {
  digest.parse(snapshot);
  if (password === source.password) throw new Error('Use a separate portable recovery key');
  await checkDirectory(destination);
  const name = 'atlas-' + randomUUID();
  const partial = path.join(destination, name + '.partial'), published = path.join(destination, name);
  await mkdir(partial, { mode: 0o700 });
  const repository = path.join(partial, 'repository');
  await mkdir(repository, { mode: 0o700 });
  const local = new RecoveryTools(config, source), portable = new RecoveryTools(config, { password, portableRepository: repository });
  await local.ready();
  await portable.ready();
  await portable.command(['init']);
  await portable.copyFrom(local, snapshot);
  // Restic assigns a new ID when copying into a repository with a different key.
  const copies = JSON.parse(await portable.command(['snapshots', '--json', '--tag', 'xenolinguist-atlas-1']));
  if (copies.length !== 1 || copies[0].original !== snapshot) throw new Error('The requested snapshot was not copied');
  const id = digest.parse(copies[0].id);
  const catalog = await inventory(config, id);
  const output = await portable.command(['backup', '--stdin', '--stdin-filename', 'atlas-current.json', '--json',
    '--tag', 'xenolinguist-inventory-1'], JSON.stringify(catalog));
  const summary = output.trim().split(/\r?\n/u).map(line => JSON.parse(line)).find(r => r.message_type === 'summary');
  const receipt = receiptSchema.parse({ version: 1, snapshot: id, inventory: summary?.snapshot_id });
  const verified = await readCatalog(config, partial, password, receipt);
  if (JSON.stringify(catalog) !== JSON.stringify(verified)) throw new Error('Recovery inventory differs');
  const result = await checkGeneration(config, partial, password, receipt, verified);
  if (result.sourceDatabase !== catalog.database) throw new Error('Backup and current database differ');
  await writeFile(path.join(partial, 'receipt.json'), JSON.stringify(receipt) + '\n', { flag: 'wx', mode: 0o600 });
  await rename(partial, published);
  return { directory: published, receipt, result };
}

export async function restorePortable(config: AtlasConfig, selected: string, newest: string, password: string,
  expectedInventory: string, expectedDatabase: string, inspect?: (restored: AtlasConfig) => Promise<void>, retainOffline = false) {
  const receipt = await receiptAt(selected), latest = await receiptAt(newest);
  if (latest.inventory !== digest.parse(expectedInventory)) throw new Error('Current inventory receipt differs');
  const current = await readCatalog(config, newest, password, latest);
  const original = selected === newest ? current : await readCatalog(config, selected, password, receipt);
  if (original.cluster !== current.cluster || original.database !== expectedDatabase || current.database !== expectedDatabase ||
      Date.parse(original.observedAt) > Date.parse(current.observedAt)) throw new Error('Unrelated or older recovery inventory');
  return checkGeneration(config, selected, password, receipt, current, inspect, retainOffline);
}
