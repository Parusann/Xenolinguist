import { execFileSync } from 'node:child_process';
import { readFile, writeFile, appendFile, mkdir, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { localOllamaUrl, ollamaJson, requireLocalModel } from '../../../server/src/services/ollama-runtime.js';
import { digest } from './corpus.js';
import { localChat, type ChatRequest } from './model.js';
import { arms, developmentCases, requestFor, schedule, type Capture, type Cell } from './r1.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
export type Row = { cell: Cell; request: ChatRequest; capture: Capture; elapsedMs: number };
export const jsonFile = async (name: string) => JSON.parse(await readFile(name, 'utf8'));
export const runtimeSeal = async () => (await jsonFile(path.join(root, 'docs/verification/m5-lexical-candidate/runtime.json'))).seal;
export async function experimentIdentity() {
  const files = ['evaluation/protocols/r1-abstention.md', ...['r1', 'r1-capture', 'model', 'contracts', 'score', 'corpus', 'prior', 'reference'].map(f => 'evaluation/src/decipherment/' + f + '.ts')];
  return Object.fromEntries(await Promise.all(files.map(async file => [file,
    digest((await readFile(path.join(root, file), 'utf8')).replaceAll('\r\n', '\n'))])));
}

export function verifyRow(row: Row, cell: Cell, request: ChatRequest, name: string) {
  if (digest(row.cell) !== digest(cell) || digest(row.request) !== digest(request) ||
      !Number.isFinite(row.elapsedMs) || row.elapsedMs < 0) throw new Error('Schedule or original request mismatch');
  if ('body' in row.capture) {
    const b = row.capture.body;
    if (b.model !== name || b.remote_host || b.remote_model) throw new Error('Unexpected response identity');
  } else if (!['error', 'timeout'].includes(row.capture.failure) || typeof row.capture.message !== 'string') {
    throw new Error('Invalid transport failure');
  }
}

async function verifyRuntime(seal: Awaited<ReturnType<typeof runtimeSeal>>) {
  if (localOllamaUrl() !== 'http://127.0.0.1:11438' ||
      (await ollamaJson('/api/version')).version !== seal.ollamaVersion) throw new Error('Expected isolated M5 runtime on 11438');
  for (const arm of arms) {
    const tag = seal[arm];
    const actual = await requireLocalModel(tag.name, AbortSignal.timeout(10000));
    const show = await ollamaJson('/api/show', { model: tag.name });
    if (actual.digest !== tag.digest || digest(show.template) !== seal.templateHash ||
        digest(show.parameters ?? '') !== seal.optionsHash || show.details?.quantization_level !== seal.quantization) {
      throw new Error('Wrong model, precision, template or options');
    }
  }
}

async function preload(name: string) {
  const start = performance.now();
  const response = await fetch(localOllamaUrl() + '/api/generate', { method: 'POST', redirect: 'error',
    headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(300000),
    body: JSON.stringify({ model: name, options: { num_ctx: 8192 }, keep_alive: '10m', stream: false }) });
  if (!response.ok || !(await response.json()).done) throw new Error('Model preload failed');
  return { model: name, elapsedMs: Math.round(performance.now() - start), loaded: await ollamaJson('/api/ps') };
}

export async function captureStudy(dir: string) {
  const cases = developmentCases(), cells = schedule(cases);
  const byId = new Map(cases.map(e => [e.learner.id, e]));
  const seal = await runtimeSeal();
  await verifyRuntime(seal);
  const inputs = { format: 'r1-development-v1', seal, code: await experimentIdentity(), cases: digest(cases), schedule: digest(cells) };
  const manifestPath = path.join(dir, 'manifest.json'), output = path.join(dir, 'records.jsonl');
  const exists = await access(dir).then(() => true, () => false);
  if (!exists) {
    await mkdir(dir);
    const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
    await writeFile(manifestPath, JSON.stringify({ inputs, commit, started: new Date().toISOString() }, null, 2) + '\n', { flag: 'wx' });
    await writeFile(output, '', { flag: 'wx' });
  } else if (digest((await jsonFile(manifestPath)).inputs) !== digest(inputs)) throw new Error('Capture identity changed');
  const saved = await readFile(output, 'utf8');
  if (saved && !saved.endsWith('\n')) throw new Error('Incomplete trailing record; preserve the capture for inspection');
  const rows = saved.trimEnd() ? saved.trimEnd().split('\n').map(l => JSON.parse(l) as Row) : [];
  for (const [i, row] of rows.entries()) {
    const cell = cells[i];
    verifyRow(row, cell, requestFor(byId.get(cell.episodeId)!, cell.condition), seal[cell.arm].name);
  }
  let loaded = '';
  for (const [i, cell] of cells.entries()) {
    if (i < rows.length) continue;
    const model = seal[cell.arm], source = byId.get(cell.episodeId)!;
    if (loaded !== model.name) {
      const record = await preload(model.name);
      await appendFile(path.join(dir, 'preloads.jsonl'), JSON.stringify({ index: i, ...record }) + '\n');
      loaded = model.name;
    }
    const request = requestFor(source, cell.condition), start = performance.now();
    const signal = AbortSignal.timeout(source.learner.budgets.timeoutMs);
    let capture: Capture;
    try {
      capture = { body: await localChat(request, { ...model, seed: 0, numCtx: 8192 }, signal) };
    } catch (error) {
      capture = { failure: signal.aborted ? 'timeout' : 'error', message: error instanceof Error ? error.message : String(error) };
    }
    const row: Row = { cell, request, capture, elapsedMs: Math.round(performance.now() - start) };
    verifyRow(row, cell, request, model.name);
    await appendFile(output, JSON.stringify(row) + '\n');
    if ((i + 1) % 32 === 0) console.log(`Captured ${i + 1}/${cells.length}`);
    if ('failure' in capture) {
      // Distinguish a service outage or changed model from a scored per-call timeout.
      await verifyRuntime(seal);
    }
  }
  await verifyRuntime(seal);
  console.log('Completed ' + cells.length + ' scheduled calls');
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv.length !== 3) throw new Error('Usage: r1-capture.ts <development-output-directory>');
  captureStudy(process.argv[2]).catch(e => { console.error(e); process.exitCode = 1; });
}
