import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { jsonLines, sha } from '../reflex/predict.js';
import { choose, type Input } from './policy.js';
import { score, type Label } from './score.js';

const fixture = new URL('../../fixtures/transfer-v1/', import.meta.url);
const archive = new URL('../../../docs/verification/r8-transfer/', import.meta.url);
const inputs = 'c20ceca22fae076c6f31c64b27b3be13ede1f93f71aef710513303bcc227373f';
const gold = '20ac9bab7fa6eecd1785228d105db2979aecc3aba5dfa109c6a3c21b5321b7ce';

async function locked<T>(name: string, hash: string) {
  const raw = await readFile(new URL(name, fixture));
  if (sha(raw) !== hash) throw new Error('R8 fixture changed ' + name);
  return jsonLines<T>(raw);
}

async function retain(name: string, bytes: Buffer, create: boolean) {
  const path = new URL(name, archive);
  if (create) await writeFile(path, bytes, { flag: 'wx' });
  else if (!(await readFile(path)).equals(bytes)) throw new Error('R8 replay differs in ' + name);
}

async function main() {
  const mode = process.argv[2];
  if (process.argv.length !== 3 || !['predict', 'score', 'verify'].includes(mode)) {
    throw new Error('Use run.ts predict|score|verify');
  }
  const schedule = await locked<Input>('inputs.jsonl', inputs);
  if (schedule.length !== 259 || new Set(schedule.map(r => r.id)).size !== schedule.length) {
    throw new Error('Unexpected R8 schedule');
  }
  const start = performance.now();
  const results = schedule.map(({ id, ...query }) => ({ id, ...choose(query) }));
  if (performance.now() - start > 60000) throw new Error('R8 prediction budget exceeded');
  const raw = Buffer.from(results.map(r => JSON.stringify(r) + '\n').join(''));
  const predictions = sha(raw);
  if (mode === 'predict') await mkdir(archive, { recursive: true });
  await retain('predictions.jsonl', raw, mode === 'predict');
  console.log('R8 predictions', results.length, predictions);
  if (mode === 'predict') return;
  // Scoring requires a complete, byte-identical replay of the separately recorded predictions.
  const labels = await locked<Label>('gold.jsonl', gold);
  const report = { inputs, gold, predictions, ...score(results, labels) };
  await retain('report.json', Buffer.from(JSON.stringify(report, null, 2) + '\n'), mode === 'score');
  console.log('R8 decision', report.criteria, { advance: report.advance });
}

void main();
