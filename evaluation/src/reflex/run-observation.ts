import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { jsonLines, sha, type Anchor, type Query } from './predict.js';
import { observe, report, type Scored, type Trial } from './observation.js';
import type { Gold, Request } from '../selector/stimuli.js';

const inputs = {
  'reflex-v1/development.inputs.jsonl': 'eb26c16c4ceb43a2bd854bcca508e26c08c16e04c6d36c4f780b42cb79afc67c',
  'reflex-v1/development.gold.jsonl': '6c58f43ddb78e290e2da225d1eae0cac2e0becfd102b351dddf3e4628b510250',
  'selector-v1/development.requests.jsonl': 'd70af7008d7ecd31fd43c381a7b03262ee4bf14bc5d975552abf08ed69d667dc',
  'selector-v1/development.labels.jsonl': '6f8b6111d72640b5f5f07d01eb6c61a69f4ba3d60b20319516ef56cd2f022ca9',
};

async function locked<T>(name: keyof typeof inputs) {
  const bytes = await readFile(new URL('../../fixtures/' + name, import.meta.url));
  if (sha(bytes) !== inputs[name]) throw new Error('Changed development fixture ' + name);
  return jsonLines<T>(bytes);
}

async function schedule() {
  type Pair = { pairId: string; anchors: Anchor[] };
  const records = await locked<Pair | Query>('reflex-v1/development.inputs.jsonl');
  const pairs = new Map<string, Anchor[]>(), related: Trial[] = [];
  for (const row of records) {
    if ('anchors' in row) pairs.set(row.pairId, row.anchors.map(({ id, source, target }) => ({ id, source, target })));
    else if (row.anchorLimit === 48) {
      const anchors = pairs.get(row.pairId);
      if (!anchors || anchors.length < 10 || anchors.length > 23) throw new Error('Unexpected development pair');
      related.push({ id: row.id, query: row.source, anchors });
    }
  }
  const requests = await locked<Request>('selector-v1/development.requests.jsonl');
  const controls = requests.slice(16).map(r => {
    const { query, pairs }: { query: string[]; pairs: [string[], string[]][] } = JSON.parse(r.messages[1].content);
    if (pairs.length !== 12) throw new Error('Unexpected control length');
    return { id: r.id, query, anchors: pairs.map(([source, target], i) => ({ id: 'p' + i, source, target })) };
  });
  if (related.length !== 127 || controls.length !== 8 || new Set([...related, ...controls].map(t => t.id)).size !== 135) {
    throw new Error('Unexpected development schedule');
  }
  return { related, controls };
}

async function evaluate() {
  const { related, controls } = await schedule();
  const predictions = [...related, ...controls].map(observe);
  // No answer file is opened until all choices and predictions have been made.
  const gold = await locked<Gold>('reflex-v1/development.gold.jsonl');
  const labels = await locked<Gold>('selector-v1/development.labels.jsonl');
  const answers = new Map([...gold, ...labels.slice(16)].map(g => [g.id, g]));
  const rows: Scored[] = predictions.map((p, i) => {
    const label = answers.get(p.id);
    const panel = i < related.length ? 'related' : 'unrelated';
    if (label?.panel !== panel) throw new Error('Mismatched development answer ' + p.id);
    return { ...p, panel, answer: label.answer };
  });
  const cases = rows.map(r => JSON.stringify(r) + '\n').join('');
  const result = { inputs, caseSha256: sha(cases), ...report(rows) };
  if (result.sensitivity.cases !== 125) throw new Error('Unexpected exact-source matches');
  return { cases, result };
}

async function main() {
  const mode = process.argv[2];
  if (process.argv.length !== 3 || !['record', 'verify'].includes(mode)) throw new Error('Use run-observation.ts record|verify');
  const { cases, result } = await evaluate();
  const folder = new URL('../../../docs/verification/r5-observation/', import.meta.url);
  if (mode === 'record') await mkdir(folder, { recursive: true });
  for (const [name, content] of [['cases.jsonl', cases], ['report.json', JSON.stringify(result, null, 2) + '\n']]) {
    const url = new URL(name, folder);
    if (mode === 'record') await writeFile(url, content, { flag: 'wx' });
    else if (!(await readFile(url)).equals(Buffer.from(content))) throw new Error('R5 replay mismatch in ' + name);
  }
  const { related: r, unrelated: u } = result;
  console.log('R5', mode, { cases: r.cases, controls: u.cases, before: r.before.exact,
    active: r.active.exact, random: r.random.exact, uniform: r.uniformExact, advance: result.advance });
}

void main();
