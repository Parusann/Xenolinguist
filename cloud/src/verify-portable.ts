/** Only disposable, publicly reproducible fixtures may cross the CI runner boundary. */
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { chmod, mkdir, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadConfig, type AtlasConfig } from './config.js';
import { testFixture } from './test-fixture.js';
import { atlasPool } from './db.js';
import { createApp } from './app.js';
import { createBackup } from './backup.js';
import { exportPortable, restorePortable } from './portable-recovery.js';

const config = await loadConfig(), phase = process.argv[2];
const local = phase === 'local';
if (!local && (process.env.GITHUB_ACTIONS !== 'true' || !['prepare','recover'].includes(phase) ||
    !JSON.parse(await readFile(path.join(config.root, 'config/research-workspace.json'), 'utf8')).ephemeral))
  throw new Error('Use local for a disposable rehearsal in the research workspace');
const directory = local ? path.join(config.root, 'temp', 'portable-test-' + randomUUID()) : path.join(config.root, 'ci-transfer');
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
// Public test inputs keep the two CI jobs independent of user secrets.
const key = local ? randomBytes(32).toString('hex') : hash('atlas-ci-fixture-' + process.env.GITHUB_RUN_ID);
const alice = { name: 'Atlas A', email: 'atlas-a@example.invalid', password: hash(key + 'a') };
const bob = { name: 'Atlas B', email: 'atlas-b@example.invalid', password: hash(key + 'b') };
const first = 'A reproducible observation.\r\n';
const request = async (base: string, route: string, method = 'GET', body?: unknown, cookie?: string) => fetch(base + route, {
  method, headers: { Origin: base, ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000), redirect: 'error',
});
async function login(base: string, account: typeof alice, signup = false) {
  const result = await request(base, '/api/auth/' + (signup ? 'sign-up' : 'sign-in') + '/email', 'POST', account);
  assert.equal(result.status, 200);
  return { id: (await result.json()).user.id as string,
    cookie: result.headers.getSetCookie().map(value => value.split(';')[0]).join('; ') };
}
async function prepare() {
  await mkdir(directory, { mode: 0o700 });
  const fixture = await testFixture(config, true);
  try {
    const { datasets, jobs } = fixture.runtime, origin = fixture.config.origin;
    const a = await login(origin, alice, true), b = await login(origin, bob, true);
    const dataset = await datasets.create(a.id, { title: 'Retained evidence', languageKind: 'known' });
    const withdrawn = await datasets.create(b.id, { title: 'Withdrawn evidence', languageKind: 'synthetic' });
    const metadata = { rights: { license: 'CC-BY-4.0', creator: 'WOLD English contributors' } };
    const catalog = await (await request(origin, '/api/reference-languages', 'GET', undefined, a.cookie)).json();
    const english = catalog.find((v: { id:string }) => v.id === 'English');
    const content = JSON.stringify(english.entries.slice(0, 8).map((v: { id:string; form:string; meaning:string }) =>
      ({ id: v.id, form: v.form, meaning: v.meaning })));
    const original = await datasets.upload(a.id, dataset.id, { key: randomUUID(), format: 'text', content: first, metadata });
    const version = await datasets.upload(a.id, dataset.id, { key: randomUUID(), format: 'json', content, metadata });
    const deleted = await datasets.upload(b.id, withdrawn.id, { key: randomUUID(), format: 'text', content: 'Withdraw after backup', metadata });
    const job = await jobs.create(a.id, version.id, { key: randomUUID() });
    const deadline = Date.now() + 60000;
    let saved = await jobs.detail(a.id, job.id);
    while (saved.status !== 'complete' && Date.now() < deadline) {
      assert(['queued', 'running'].includes(saved.status));
      await new Promise(resolve => setTimeout(resolve, 200));
      saved = await jobs.detail(a.id, job.id);
    }
    assert.equal(saved.report?.state, 'complete');
    const source = { password: randomBytes(32).toString('hex'), directory: path.join(fixture.location, 'source-only') };
    // Model a withdrawal without deleting Alice's data. Only this disposable database gets synthetic grants.
    const changeConsent = async (enabled: boolean) => {
      const url = new URL(fixture.config.adminDatabaseUrl!);
      assert.match(url.pathname, /^\/xeno_atlas_test_[a-f0-9]{12}$/u);
      assert.equal(url.pathname, '/' + fixture.database);
      const admin = atlasPool(url.toString(), 1);
      try {
        const changed = await admin.query(`UPDATE atlas.consents SET allow_comparison=$3, allow_publication=$3,
          allow_training=$3, updated_at=now() WHERE dataset_id=$1 AND owner_id=$2
          AND allow_comparison<>$3 AND allow_publication<>$3 AND allow_training<>$3`, [dataset.id, a.id, enabled]);
        assert.equal(changed.rowCount, 1);
      } finally { await admin.end(); }
    };
    await changeConsent(true);
    const earlier = await createBackup(fixture.config, source);
    const previous = await exportPortable(fixture.config, source, earlier.snapshotId, directory, key);
    assert.equal(previous.result.reconciliation.disabledConsents, 1);
    await changeConsent(false);
    await datasets.remove(b.id, withdrawn.id);
    await fixture.runtime.worker.cleanupPending();
    const later = await createBackup(fixture.config, source);
    const latest = await exportPortable(fixture.config, source, later.snapshotId, directory, key);
    assert.equal(latest.result.reconciliation.disabledConsents, 0);
    const proof = { database: fixture.database, selected: path.basename(previous.directory), newest: path.basename(latest.directory),
      inventory: latest.receipt.inventory, retained: dataset.id, owner: a.id, deletedDataset: withdrawn.id, deletedVersion: deleted.id,
      original: original.id, version: version.id, content: hash(content), job: job.id, report: hash(JSON.stringify(saved.report)) };
    await writeFile(path.join(directory, 'fixture.json'), JSON.stringify(proof), { flag: 'wx' });
  } finally { await fixture.cleanup(); }
}

async function recover() {
  const proof = JSON.parse(await readFile(path.join(directory, 'fixture.json'), 'utf8'));
  assert.match(proof.database, /^xeno_atlas_test_[a-f0-9]{12}$/u);
  for (const name of [proof.selected, proof.newest]) assert.match(name, /^atlas-[a-f0-9-]{36}$/u);
  const selected = path.join(directory, proof.selected), newest = path.join(directory, proof.newest);
  const setup = atlasPool(config.adminDatabaseUrl!, 1);
  try {
    assert.equal((await setup.query('SELECT 1 FROM pg_database WHERE datname=$1', [proof.database])).rowCount, 0);
    const limited = await setup.query(`SELECT rolname FROM pg_roles WHERE rolname IN ('atlas_app','atlas_auth','atlas_worker')
      AND rolcanlogin AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreatedb AND NOT rolcreaterole`);
    assert.equal(limited.rowCount, 3);
  } finally { await setup.end(); }
  const check = (secret: string, inventory: string, target = selected) =>
    restorePortable(config, target, newest, secret, inventory, proof.database);
  await assert.rejects(check(randomBytes(32).toString('hex'), proof.inventory), /wrong password|no key found/iu);
  await assert.rejects(check(key, '0'.repeat(64)), /inventory receipt/u);
  const checkConsent = async (admin: ReturnType<typeof atlasPool>) => {
    const consent = await admin.query(`SELECT dataset_id, owner_id, allow_comparison, allow_publication, allow_training
      FROM atlas.consents`);
    assert.deepEqual(consent.rows, [{ dataset_id: proof.retained, owner_id: proof.owner,
      allow_comparison: false, allow_publication: false, allow_training: false }]);
  };
  const inspect = async (restored: AtlasConfig) => {
    const admin = atlasPool(restored.adminDatabaseUrl!, 1);
    try {
      for (const table of ['session', 'desktop_tokens', 'desktop_grants', 'verification'])
        assert.equal((await admin.query('SELECT 1 FROM auth.' + table + ' LIMIT 1')).rowCount, 0);
      assert.equal((await admin.query('SELECT 1 FROM atlas.objects')).rowCount, 2);
      await checkConsent(admin);
    } finally { await admin.end(); }
    const server = createServer();
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address(); assert(address && typeof address !== 'string');
    const origin = 'http://127.0.0.1:' + address.port;
    const runtime = createApp({ ...restored, origin });
    server.on('request', runtime.app);
    try {
      const a = await login(origin, alice), b = await login(origin, bob);
      assert.equal(a.id, proof.owner);
      const get = (route: string, cookie: string) => request(origin, '/api/' + route, 'GET', undefined, cookie);
      const download = (id: string) => 'versions/' + id + '/download';
      assert.equal((await (await get('datasets/' + proof.retained, a.cookie)).json()).versions.length, 2);
      assert.equal(await (await get(download(proof.original), a.cookie)).text(), first);
      assert.equal(hash(await (await get(download(proof.version), a.cookie)).text()), proof.content);
      assert.equal(hash(JSON.stringify(await (await get('jobs/' + proof.job + '/report', a.cookie)).json())), proof.report);
      for (const route of ['datasets/' + proof.retained, download(proof.original), download(proof.version),
        'jobs/' + proof.job, 'jobs/' + proof.job + '/report',
        'datasets/' + proof.deletedDataset, download(proof.deletedVersion)]) assert.equal((await get(route, b.cookie)).status, 404);
    } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await runtime.close(); }
  };
  // Damage only a disposable pack and restore its exact bytes even when the assertion fails.
  const data = path.join(selected, 'repository/data');
  const pack = (await readdir(data, { recursive:true, withFileTypes:true })).find(entry => entry.isFile());
  assert(pack);
  const file = path.join(pack.parentPath, pack.name);
  assert.equal(await realpath(file), file);
  assert(file.startsWith(data + path.sep));
  const mode = (await stat(file)).mode & 0o777;
  const bytes = await readFile(file), broken = Buffer.from(bytes);
  broken[0] ^= 1;
  // Linux restic packs are read-only. Permit this controlled fault only on the disposable fixture.
  if (process.platform !== 'win32') await chmod(file, 0o600);
  try {
    await writeFile(file, broken);
    await assert.rejects(check(key, proof.inventory), /restic.*failed/iu);
  } finally {
    await writeFile(file, bytes);
    if (process.platform !== 'win32') await chmod(file, mode);
  }
  const restored = await restorePortable(config, selected, newest, key, proof.inventory, proof.database, inspect);
  assert.equal(restored.restoredAccounts, 2); assert.equal(restored.replayedReports, 1); assert.equal(restored.objects, 3);
  assert.equal(restored.reconciliation?.removedDatasets, 1);
  assert.equal(restored.reconciliation.disabledConsents, 1);
  // Both services run on the same loopback address and share the sign-in rate limit.
  await new Promise(resolve => setTimeout(resolve, 11000));
  const latest = await restorePortable(config, newest, newest, key, proof.inventory, proof.database, inspect, !local);
  assert.equal(latest.reconciliation?.removedDatasets, 0);
  assert.equal(latest.reconciliation.disabledConsents, 0);
  // Only the ephemeral destination runner keeps a recovered database after the verifier closes.
  if (!local) {
    assert(latest.offline);
    const recovered = new URL(config.adminDatabaseUrl!);
    recovered.pathname = '/' + latest.offline.database;
    const reopened = atlasPool(recovered.toString(), 1);
    try {
      await checkConsent(reopened);
      assert.equal((await reopened.query('SELECT id FROM atlas.dataset_versions')).rowCount, 2);
      assert.equal((await reopened.query("SELECT id FROM atlas.jobs WHERE status='complete'")).rowCount, 1);
      assert.equal((await readdir(latest.offline.objects)).length, 2);
      assert.deepEqual(await readdir(path.dirname(latest.offline.objects)), ['objects']);
    } finally { await reopened.end(); }
  }
  const evidence = { checkedAt: new Date().toISOString(), mode: local ? 'local-source-retired' : 'separate-ci-jobs',
    sourceDatabaseAbsent: true, limitedRoles: 3, rejected: ['wrong key', 'wrong inventory receipt', 'damaged pack'],
    signInsPerRestore: 2, privateAccessChecked: true, retainedVersions: 2, deletedEvidenceUnavailable: true,
    retainedPermissionsDisabledBeforeSignIn: ['comparison', 'publication', 'training'],
    older: restored, latest, passed: true };
  console.log(JSON.stringify(evidence, null, 2));
  if (!local) await writeFile(path.join(config.root, 'portable-verification.json'), JSON.stringify(evidence, null, 2));
}

if (local || phase === 'prepare') await prepare();
if (local || phase === 'recover') await recover();
if (local && await realpath(directory) === directory && /^portable-test-[a-f0-9-]{36}$/u.test(path.basename(directory)))
  await rm(directory, { recursive: true });
