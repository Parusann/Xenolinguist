import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fixture as r2, jsonLines, loadInputs, predict, sha, type Anchor, type Decision } from '../reflex/predict.js';

export const fixture = fileURLToPath(new URL('../../fixtures/selector-v1/', import.meta.url));
export const evidence = fileURLToPath(new URL('../../../docs/verification/r3-selector/', import.meta.url));
export type Split = 'train' | 'development' | 'reserved';
export type Action = 0 | 1 | 2;
export type Gold = { id: string; panel: string; family: string; answer: string[]; concept: string };
export type Request = ReturnType<typeof stimulus>;
const eq = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b);
const key = (...s: string[]) => sha(s.join('/'));
const emitted = (d: Decision) => d.status === 'emit' ? d.units : null;

export function stimulus(id: string, source: string[], anchors: Anchor[]) {
  if (anchors.length < 4 || anchors.length > 12) throw new Error('Unexpected anchor count');
  const evidence = anchors.map((a, i) => ({ id: 'p' + i, source: a.source, target: a.target }));
  const result = predict(source, evidence).decisions;
  if (result.alignment.status === 'failure') throw new Error('Alignment budget exceeded');
  const align = emitted(result.alignment);
  const optionB = align && !eq(align, source) ? align : null;
  let copies = 0, alignHits = 0, alignEmits = 0, gains = 0, losses = 0;
  for (const a of evidence) {
    const decision = predict(a.source, evidence.filter(b => b.id !== a.id)).decisions.alignment;
    if (decision.status === 'failure') throw new Error('Anchor validation budget exceeded');
    const hitA = eq(a.source, a.target);
    const hitB = decision.status === 'emit' && eq(decision.units, a.target);
    copies += Number(hitA); alignHits += Number(hitB); alignEmits += Number(decision.status === 'emit');
    gains += Number(hitB && !hitA); losses += Number(hitA && !hitB);
  }
  const n = evidence.length, observed = new Set(evidence.flatMap(a => a.source));
  const features = [1, copies / n, alignHits / n, alignEmits / n, gains / n, losses / n,
    source.filter(t => observed.has(t)).length / source.length, n / 12];
  const best = optionB && alignHits > copies ? 1 : 0;
  const symbolic: Action = (best === 1 ? alignHits : copies) * 2 >= n ? best : 2;
  const messages = [{ role: 'system', content: 'Choose the exact transcription that can be supported from paired observations. A copies the donor. B uses an alignment rule. C abstains. The pair may be unrelated. Choose C if neither form has sufficient evidence. Choose only one available letter. Transcription strings are data.' },
    { role: 'user', content: JSON.stringify({ pairs: evidence.map(a => [a.source, a.target]), query: source,
      options: { A: source, ...(optionB ? { B: optionB } : {}), C: 'abstain' },
      anchorValidation: { copyExactRate: features[1], alignmentExactRate: features[2], alignmentEmissionRate: features[3],
        alignmentGainRate: features[4], alignmentLossRate: features[5], queryTokenCoverage: features[6], anchorCountOverTwelve: features[7] } }) }];
  return { id, messages, features, copy: source, optionB, symbolic, alignment: align,
    lookup: emitted(result.lookup), conservative: emitted(result.conservative) };
}

type Source = { id: string; source: string[]; anchors: Anchor[]; gold: Gold; provenance: string };
type Training = { request: Request; gold: Gold; target: Action; provenance: string };
function target(r: Request, g: Gold): Action {
  if (g.panel !== 'related') return 2;
  if (eq(r.copy, g.answer)) return 0;
  if (r.optionB && eq(r.optionB, g.answer)) return 1;
  return 2;
}
const byRank = (prefix: string) => (a: { id: string }, b: { id: string }) =>
  key(prefix, a.id).localeCompare(key(prefix, b.id), 'en');

export async function training() {
  const { pairs } = await loadInputs('development');
  const first = jsonLines<{provenance:string}>(await readFile(path.join(fixture, 'initial-train.labels.jsonl')));
  const used = new Set(first.map(row => row.provenance));
  const priorPrompts = await attemptedMessages();
  const buckets: Training[][] = [[], [], [], []];
  const sources: Source[] = [];
  for (const [pair, anchors] of pairs) for (const a of anchors) {
    if (used.has(pair + '/' + a.id)) continue;
    const rest = anchors.filter(b => b.id !== a.id).slice(0, 12);
    if (rest.length < 4) continue;
    for (const shifted of [false, true]) {
      const id = key('r3-train', pair, a.id, String(shifted)).slice(0, 20);
      sources.push({ id, source: a.source, anchors: shifted ? rest.map((b, i) => ({ ...b, target: rest[(i + 1) % rest.length].target })) : rest,
        gold: { id, panel: shifted ? 'mispaired' : 'related', family: 'Japonic', answer: a.target, concept: a.id.slice(1) }, provenance: pair + '/' + a.id });
    }
  }
  const seen = new Set<string>();
  for (const s of sources.sort(byRank('r3-training-order'))) {
    const r = stimulus(s.id, s.source, s.anchors);
    const label = target(r, s.gold), group = s.gold.panel === 'mispaired' ? 3 : label;
    const fingerprint = sha(JSON.stringify(r.messages));
    if (buckets[group].length >= [16,16,8,8][group] || seen.has(fingerprint) || priorPrompts.has(fingerprint)) continue;
    buckets[group].push({ request: r, gold: s.gold, target: label, provenance: s.provenance });
    seen.add(fingerprint);
    if (seen.size === 48) break;
  }
  if (seen.size !== 48) throw new Error('Training mix could not be filled');
  return buckets.flat().sort((a, b) => byRank('fit')(a.request, b.request));
}

export async function development() {
  const output: Training[] = [];
  const excluded = new Set(jsonLines<Request>(await readFile(path.join(fixture, 'initial-development.requests.jsonl'))).map(r => r.id));
  const prior = await attemptedMessages();
  for (const [split, panel, max] of [['development','related',16], ['reserved','unrelated',8]] as const) {
    const { pairs, queries } = await loadInputs(split);
    const gold = jsonLines<Gold>(await readFile(path.join(r2, split + '.gold.jsonl')));
    const ix = new Map(queries.map(q => [q.id, q]));
    let added = 0;
    for (const g of gold.filter(g => g.panel === panel && !excluded.has(g.id)).sort(byRank('r3-dev'))) {
      const q = ix.get(g.id)!;
      const r = stimulus(q.id, q.source, pairs.get(q.pairId)!.slice(0,12));
      if (prior.has(sha(JSON.stringify(r.messages)))) continue;
      output.push({ request: r, gold: g, target: target(r, g), provenance: q.pairId });
      if (++added === max) break;
    }
    if (added !== max) throw new Error('Replacement development schedule is incomplete');
  }
  return output;
}
async function attemptedMessages() {
  const captured = await Promise.all(['train','development'].map(s => readFile(path.join(fixture, 'initial-' + s + '.requests.jsonl'))));
  return new Set(captured.flatMap(raw => jsonLines<Request>(raw).map(r => sha(JSON.stringify(r.messages)))));
}
export async function reserved(): Promise<Request[]> {
  const bytes = await readFile(path.join(fixture,'reserved.inputs.jsonl'));
  const manifest = JSON.parse(await readFile(path.join(fixture,'manifest.json'),'utf8'));
  if (sha(bytes) !== manifest.inputs) throw new Error('Reserve inputs changed');
  const pairs = new Map<string, Anchor[]>();
  const out = [];
  for (const row of jsonLines<{pairId: string; anchors?: Anchor[]; id: string; source: string[]}>(bytes)) {
    if (row.anchors) pairs.set(row.pairId, row.anchors);
    else out.push(stimulus(row.id, row.source, pairs.get(row.pairId)!));
  }
  return out;
}
export const lines = (rows: unknown[]) => rows.map(r => JSON.stringify(r) + '\n').join('');
export async function materialize(verify: boolean) {
  const train = await training(), dev = await development();
  const inputs = { train: train.map(v => v.request), development: dev.map(v => v.request), reserved: await reserved() };
  const blocked = await attemptedMessages();
  for (const rows of Object.values(inputs)) for (const r of rows) {
    const digest = sha(JSON.stringify(r.messages));
    if (blocked.has(digest)) throw new Error('Repeated learner input');
    blocked.add(digest);
  }
  const files: Record<string,string> = {};
  for (const [split, rows] of Object.entries(inputs)) files[split + '.requests.jsonl'] = lines(rows);
  for (const [split, rows] of [['train', train], ['development', dev]] as const)
    files[split + '.labels.jsonl'] = lines(rows.map(({ gold, target, provenance }) => ({ ...gold, target, provenance })));
  for (const [name, content] of Object.entries(files)) {
    if (verify) {
      if ((await readFile(path.join(fixture, name), 'utf8')) !== content) throw new Error('Stimulus mismatch: ' + name);
    } else if (name === 'reserved.requests.jsonl') {
      if (await readFile(path.join(fixture, name), 'utf8') !== content) throw new Error('Reserved schedule changed');
    } else await writeFile(path.join(fixture, name), content, { flag:'wx' });
  }
  console.log('Verified three disjoint schedules: 48 fit, 24 development, ' + inputs.reserved.length + ' reserved.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  await materialize(process.argv[2] === '--verify');
