/** Disposable loopback workload. No production schema, credentials or data are used. */
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { loadConfig } from './config.js';
import { atlasPool } from './db.js';
import { testFixture } from './test-fixture.js';
import type { ComparisonReport, ReferenceLanguage } from '../../shared/schemas/atlas-comparison.js';

const owners = 3, rounds = 4, entries = 5000, pollMs = 100;
const personal = process.argv[2] === '--personal';
if (process.argv.length > (personal ? 3 : 2)) throw new Error('Expected --personal or no arguments');
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
type Account = { label: string; cookie: string };
type Dataset = Account & { dataset: string; version: string; digest: string; uploadMs: number };
type Job = { id: string; attempts: number; status: string; version_id: string };
const fixture = await testFixture(await loadConfig(), true);
const { origin } = fixture.config;
const { worker } = fixture.runtime;

async function request(account: Account | null, route: string, status = 200, method = 'GET', data?: unknown) {
  const response = await fetch(origin + '/api/' + route, {
    method, signal: AbortSignal.timeout(30000), redirect: 'error', body: data === undefined ? undefined : JSON.stringify(data),
    headers: { Origin: origin, ...(data ? { 'Content-Type': 'application/json' } : {}),
      ...(account ? { Cookie: account.cookie } : {}) },
  });
  assert.equal(response.status, status, method + ' ' + route + ' returned ' + response.status);
  return response;
}

async function register(label: string): Promise<Account> {
  const response = await request(null, 'auth/sign-up/email', 200, 'POST', {
    name: 'Test ' + label, email: label + '@example.invalid', password: randomBytes(32).toString('hex'),
  });
  const cookie = response.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  assert(cookie);
  await response.arrayBuffer();
  return { label, cookie };
}

async function upload(account: Account, content: string, key: string): Promise<Dataset> {
  const dataset = (await (await request(account, 'datasets', 201, 'POST',
    { title: 'Load test ' + account.label, languageKind: 'synthetic' })).json()).id as string;
  const body = { format: 'json', key, content, metadata: {
    rights: { license: 'CC-BY-4.0', creator: 'WOLD English contributors, synthetic forms' },
  } };
  const start = performance.now();
  const version = (await (await request(account, 'datasets/' + dataset + '/versions', 201, 'POST', body)).json()).id as string;
  const uploadMs = performance.now() - start;
  const digest = sha(content);
  assert.equal(sha(await (await request(account, 'versions/' + version + '/download')).text()), digest);
  return { ...account, dataset, version, digest, uploadMs };
}

async function enqueue(data: Dataset, key: string): Promise<Job> {
  const job: Job = await (await request(data, 'versions/' + data.version + '/jobs', 202, 'POST', { key })).json();
  assert.equal(job.version_id, data.version);
  return job;
}

async function exported(data: Dataset, id: string) {
  const response = await request(data, 'jobs/' + id + '/report');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const report: ComparisonReport = await response.json();
  assert.equal(report.input.versionId, data.version);
  assert.equal(report.input.objectSha256, data.digest);
  assert.equal(report.state, 'complete');
  const pairs = report.matches.flatMap(match => match.pairs);
  assert(pairs.length > 0 && pairs.every(pair => pair.queryId.startsWith(data.label + '-')));
  return report.resources.durationMs;
}

async function waitForReports(data: Dataset, ids: string[], submitted: Map<string, number>) {
  const pending = new Set(ids), results = [];
  const deadline = performance.now() + 90000;
  while (pending.size) {
    assert(performance.now() < deadline, 'Timed out waiting for ' + data.label);
    const jobs: Job[] = await (await request(data, 'versions/' + data.version + '/jobs')).json();
    assert(jobs.every(job => job.version_id === data.version));
    assert.equal(jobs.filter(job => pending.has(job.id)).length, pending.size);
    for (const job of jobs) {
      if (!pending.has(job.id) || ['queued', 'running'].includes(job.status)) continue;
      assert.equal(job.status, 'complete');
      assert.equal(job.attempts, 1);
      const engineMs = await exported(data, job.id);
      const wallMs = performance.now() - submitted.get(job.id)!;
      results.push({ id: job.id, label: data.label, engineMs, wallMs });
      pending.delete(job.id);
    }
    if (pending.size) await sleep(pollMs);
  }
  return results;
}

// Observe state transitions inside the disposable database. HTTP polling can miss short running states.
async function observe(pool: ReturnType<typeof atlasPool>) {
  assert.match(fixture.database, /^xeno_atlas_test_[a-f0-9]{12}$/u);
  assert.equal((await pool.query('SELECT current_database() AS name')).rows[0].name, fixture.database);
  await pool.query(`CREATE TABLE atlas.test_events(job uuid, status text, observed timestamptz DEFAULT clock_timestamp(),
      PRIMARY KEY(job,status));
    GRANT INSERT ON atlas.test_events TO atlas_app,atlas_worker;
    CREATE FUNCTION atlas.test_event() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      INSERT INTO atlas.test_events(job,status) VALUES (NEW.id,NEW.status);
      RETURN NEW;
    END; $$;
    CREATE TRIGGER test_event AFTER INSERT OR UPDATE OF status ON atlas.jobs
      FOR EACH ROW EXECUTE FUNCTION atlas.test_event();`);
}

async function restart(data: Dataset[], spare: Dataset) {
  // Stage cancellation, deletion and a surviving job before restarting just the worker.
  await worker.stop();
  const key = randomUUID(), began = performance.now();
  const [cancel, keep, remove] = await Promise.all([data[0], data[1], spare].map(d => enqueue(d, key)));
  assert.equal(new Set([cancel.id, keep.id, remove.id]).size, owners);
  assert.equal((await (await request(data[0], 'jobs/' + cancel.id + '/cancel', 200, 'POST')).json()).status, 'cancelled');
  await (await request(spare, 'datasets/' + spare.dataset, 200, 'DELETE')).arrayBuffer();
  await (await request(spare, 'jobs/' + remove.id, 404)).arrayBuffer();
  await worker.start();
  await waitForReports(data[1], [keep.id], new Map([[keep.id, began]]));
  const cancelled = await (await request(data[0], 'jobs/' + cancel.id)).json();
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.attempts, 0);
  await (await request(data[0], 'jobs/' + cancel.id + '/report', 409)).arrayBuffer();
  await (await request(spare, 'jobs/' + remove.id + '/report', 404)).arrayBuffer();
}

async function privateAccess(data: Dataset[], ids: string[]) {
  let rejected = 0;
  for (const [index, target] of data.entries()) {
    for (const other of data.filter(d => d.label !== target.label)) {
      const hidden = async (route: string, method = 'GET', body?: unknown) => {
        await (await request(other, route, 404, method, body)).arrayBuffer();
        rejected++;
      };
      const version = 'versions/' + target.version, job = 'jobs/' + ids[index];
      await hidden('datasets/' + target.dataset);
      await hidden(version + '/entries');
      await hidden(version + '/download');
      await hidden(version + '/jobs');
      await hidden(version + '/jobs', 'POST', { key: randomUUID() });
      await hidden(job);
      await hidden(job + '/report');
      await hidden(job + '/cancel', 'POST');
      await hidden('datasets/' + target.dataset, 'DELETE');
    }
    assert.equal(sha(await (await request(target, 'versions/' + target.version + '/download')).text()), target.digest);
    await exported(target, ids[index]);
  }
  return rejected;
}

const ms = (n: number) => Math.round(n * 100) / 100;
function distribution(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  assert(sorted.length && sorted.every(n => Number.isFinite(n) && n >= 0));
  return { samples: sorted.length, p50: ms(sorted[Math.ceil(sorted.length / 2) - 1]),
    p95: ms(sorted[Math.ceil(sorted.length * 0.95) - 1]), maximum: ms(sorted[sorted.length - 1]) };
}

async function measurements(pool: ReturnType<typeof atlasPool>, results: Awaited<ReturnType<typeof waitForReports>>) {
  const events = await pool.query<{ id: string; wait_ms: number; service_ms: number; gap_ms: number | null }>(
    `SELECT q.job AS id, extract(epoch FROM r.observed-q.observed)::float8 * 1000 AS wait_ms,
      extract(epoch FROM c.observed-r.observed)::float8 * 1000 AS service_ms,
      extract(epoch FROM r.observed-lag(c.observed) OVER (ORDER BY r.observed))::float8 * 1000 AS gap_ms
    FROM atlas.test_events q JOIN atlas.test_events r USING(job) JOIN atlas.test_events c USING(job)
    WHERE q.status='queued' AND r.status='running' AND c.status='complete' AND q.job=ANY($1::uuid[])
    ORDER BY r.observed`, [results.map(item => item.id)]);
  assert.equal(events.rowCount, results.length);
  return events.rows.map(({ id, wait_ms, service_ms, gap_ms }) => {
    const item = results.find(result => result.id === id)!;
    return { account: item.label, queueMs: ms(wait_ms), serviceMs: ms(service_ms),
      gapMs: gap_ms === null ? null : ms(gap_ms), engineMs: ms(item.engineMs), submitToExportMs: ms(item.wallMs) };
  });
}

async function sequential(owner: Dataset, pool: ReturnType<typeof atlasPool>, references: number) {
  const results = [], count = 10;
  for (let i = 0; i < count; i++) {
    const start = performance.now(), job = await enqueue(owner, randomUUID());
    const [result] = await waitForReports(owner, [job.id], new Map([[job.id, start]]));
    results.push(result);
  }
  assert.equal(new Set(results.map(item => item.id)).size, count);
  const samples = await measurements(pool, results);
  // Reopening the first report must still work after the later comparisons.
  await exported(owner, results[0].id);
  const jobs: Job[] = await (await request(owner, 'versions/' + owner.version + '/jobs')).json();
  assert.equal(jobs.length, count);
  assert(jobs.every(job => job.status === 'complete' && job.attempts === 1));
  return { version: 'atlas-personal-workload-1', checkedAt: new Date().toISOString(), platform: process.platform,
    workload: { owners: 1, sequentialComparisons: count, entries, formLength: 96, meanings: 8, pollMs, references },
    uploadMs: ms(owner.uploadMs), firstReportReopened: true, completed: jobs.length, timingsMs: {
      queue: distribution(samples.map(row => row.queueMs)), service: distribution(samples.map(row => row.serviceMs)),
      submitToExport: distribution(samples.map(row => row.submitToExportMs)),
    }, samples, passed: true };
}

async function burst(data: Dataset[], pool: ReturnType<typeof atlasPool>) {
  const keys = Array.from({ length: rounds }, () => randomUUID());
  const submitted = new Map<string, number>();
  const start = performance.now(), cpu = process.cpuUsage();
  const queues: string[][] = data.map(() => []);
  for (const key of keys) {
    await Promise.all(data.map(async (d, i) => {
      const began = performance.now(), job = await enqueue(d, key);
      queues[i].push(job.id);
      submitted.set(job.id, began);
    }));
  }
  assert.equal(submitted.size, owners * rounds);
  await Promise.all(data.map(async (d, i) => assert.equal((await enqueue(d, keys[0])).id, queues[i][0])));
  const results = (await Promise.all(data.map((d, i) => waitForReports(d, queues[i], submitted)))).flat();
  const elapsedMs = ms(performance.now() - start), usage = process.cpuUsage(cpu);
  assert.equal(results.length, owners * rounds);
  const samples = await measurements(pool, results);
  const progress = data.map(({ label, uploadMs }) => {
    const jobs = samples.filter(row => row.account === label);
    assert.equal(jobs.length, rounds);
    return { account: label, uploadMs: ms(uploadMs), completed: jobs.length,
      lastCompletion: samples.map(row => row.account).lastIndexOf(label) + 1 };
  });
  const rejected = await privateAccess(data, queues.map(queue => queue[0]));
  assert.equal(rejected, 54);
  const storage = (await pool.query(`SELECT pg_database_size(current_database())::float8 AS database_bytes,
    (SELECT sum(bytes)::float8 FROM atlas.objects) AS object_bytes`)).rows[0];
  assert.equal((await pool.query("SELECT 1 FROM atlas.jobs WHERE status='complete'")).rowCount, results.length + 1);
  assert.equal((await pool.query("SELECT 1 FROM atlas.jobs WHERE status NOT IN ('complete','cancelled')")).rowCount, 0);
  return { elapsedMs, progress, rejected, timingsMs: {
    queue: distribution(samples.map(row => row.queueMs)), service: distribution(samples.map(row => row.serviceMs)),
    betweenJobs: distribution(samples.flatMap(row => row.gapMs === null ? [] : [row.gapMs])),
    submitToExport: distribution(samples.map(row => row.submitToExportMs)),
  }, processCpuMs: ms((usage.system + usage.user) / 1000), maximumRssKiB: process.resourceUsage().maxRSS,
  storage, samples };
}

async function run() {
  const pool = atlasPool(fixture.config.adminDatabaseUrl!, 1);
  try {
    await observe(pool);
    const accounts = await Promise.all((personal ? ['alpha'] : ['alpha', 'beta', 'gamma']).map(register));
    const catalog: ReferenceLanguage[] = await (await request(accounts[0], 'reference-languages')).json();
    const english = catalog.find(ref => ref.id === 'English')!;
    const uploadKey = randomUUID();
    const data = await Promise.all(accounts.map((a, i) => upload(a, JSON.stringify(
      Array.from({ length: entries }, (_, row) => ({ id: a.label + '-' + row,
        form: 'θχφ'[i].repeat(96), meaning: english.entries[row % 8].meaning }))), uploadKey)));
    if (personal) return await sequential(data[0], pool, catalog.length);
    assert.equal(new Set(data.map(d => d.version)).size, owners);
    const spare = await upload(accounts[2], JSON.stringify([{ id: 'remove', form: 'a', meaning: 'water' }]), randomUUID());
    await restart(data, spare);
    const result = await burst(data, pool);
    return { version: 'atlas-private-workload-1', checkedAt: new Date().toISOString(), platform: process.platform,
      workload: { owners, rounds, entriesPerOwner: entries, formLength: 96, meanings: 8, pollMs, references: catalog.length },
      checks: ['Worker restart preserved a queued job and respected cancellation and dataset deletion.',
        'Concurrent uploads and repeat submissions with identical keys stayed owner-scoped.',
        'All accounts received four distinct reports for their own version, bytes and entry IDs.',
        'All six ordered pairs of accounts rejected nine foreign operations apiece.'],
      ...result, passed: true };
  } finally { await pool.end(); }
}

const record = await run().finally(fixture.cleanup);
console.log(JSON.stringify(record, null, 2));
