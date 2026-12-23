import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { jsonLines, sha } from '../reflex/predict.js';
import { propose, type Input } from './policy.js';
import { score, type Label } from './score.js';

const fixture = new URL('../../fixtures/position-v1/', import.meta.url);
const archive = new URL('../../../docs/verification/r10-position/', import.meta.url);
const inputs = '6d75f20a7c0fc5ff7b5723a4a1df31ccda35e423594d208e6f06b9886fbb98e3';
const gold = '346fef457f4ddd6a33c2aec53d4154d70bd2d78c3fa486b9db87f10466d4ff5a';

async function locked<T>(file: string, digest: string) {
  const data = await readFile(new URL(file, fixture));
  if (sha(data) !== digest) throw new Error('R10 fixture changed ' + file);
  return jsonLines<T>(data);
}

async function retain(file: string, bytes: Buffer, create: boolean) {
  const path = new URL(file, archive);
  if (create) await writeFile(path, bytes, { flag: 'wx' });
  else if (!(await readFile(path)).equals(bytes)) throw new Error('R10 replay differs in ' + file);
}

async function main() {
  const mode = process.argv[2];
  if (process.argv.length !== 3 || !['predict', 'score', 'verify'].includes(mode)) {
    throw new Error('Use run.ts predict|score|verify');
  }
  const rows = await locked<Input>('inputs.jsonl', inputs);
  if (rows.length !== 373 || new Set(rows.map(row => row.id)).size !== rows.length) {
    throw new Error('Unexpected R10 schedule');
  }
  const start = performance.now();
  const results = rows.map(({ id, source, anchors }) => ({ id, ...propose({ source, anchors }) }));
  if (performance.now() - start > 60000) throw new Error('R10 prediction budget exceeded');
  const raw = Buffer.from(results.map(r => JSON.stringify(r) + '\n').join(''));
  if (mode === 'predict') await mkdir(archive, { recursive: true });
  await retain('predictions.jsonl', raw, mode === 'predict');
  const predictions = sha(raw);
  console.log('R10 predictions', rows.length, predictions);
  if (mode === 'predict') return;

  // The scoring key is read only after reproducing the complete retained predictions.
  const labels = await locked<Label>('gold.jsonl', gold);
  const report = { inputs, gold, predictions, ...score(results, labels) };
  await retain('report.json', Buffer.from(JSON.stringify(report, null, 2) + '\n'), mode === 'score');
  console.log('R10 decision', report.criteria, { advance: report.advance });
}

void main();
