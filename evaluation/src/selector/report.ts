import { readFile, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { jsonLines } from '../reflex/predict.js';
import { fixture, evidence, lines, materialize, type Action, type Gold, type Request, type Split } from './stimuli.js';
import { choose, decode, fit, hash, type Bundle } from './policy.js';

const pretty = (x: unknown) => JSON.stringify(x, null, 2) + '\n';
async function load(split: Split) {
  const raw = await readFile(path.join(fixture, split + '.requests.jsonl'));
  const requests = jsonLines<Request>(raw);
  const archive = await readFile(path.join(evidence, split + '.json.gz'));
  const bundle: Bundle = JSON.parse(gunzipSync(archive, { maxOutputLength: 16*1024*1024 }).toString('utf8'));
  if (bundle.meta.split !== split) throw new Error('Capture split mismatch');
  const samples = decode(requests, raw, bundle);
  const goldBytes = await readFile(path.join(fixture, split + (split === 'reserved' ? '.gold.jsonl' : '.labels.jsonl')));
  if (split === 'reserved') {
    const lock = JSON.parse(await readFile(path.join(fixture, 'manifest.json'), 'utf8'));
    if (hash(goldBytes) !== lock.gold) throw new Error('Fresh holdout key changed');
  }
  const gold = jsonLines<Gold & {target?: Action}>(goldBytes);
  if (gold.length !== requests.length || gold.some((g,i) => g.id !== requests[i].id)) throw new Error('Gold alignment mismatch');
  return { samples, gold, bundle, sha: hash(archive), goldSha: hash(goldBytes), runtime: bundle.meta.runtime };
}
const k = (v: string[]) => JSON.stringify(v);
const same = (a: string[] | null, b: string[]) => a !== null && k(a) === k(b);
function tally() {
  return { cases: 0, emitted: 0, exact: 0, exactChanged: 0, wrong: 0, unsupported: 0, abstained: 0, failures: 0, attainable: 0 };
}
export function passes(candidate: ReturnType<typeof tally>, base: ReturnType<typeof tally>, copy: ReturnType<typeof tally>,
  negative: ReturnType<typeof tally>, negativeBase: ReturnType<typeof tally>) {
  const criteria = { gainOverBoth: candidate.exact > Math.max(base.exact, copy.exact),
    changed: candidate.exactChanged >= 1, precision: candidate.emitted > 0 && candidate.exact * 2 >= candidate.emitted,
    wrongRelated: candidate.wrong <= base.wrong + 2, unrelated: negative.unsupported <= Math.min(1, negativeBase.unsupported),
    complete: !candidate.failures && !negative.failures && !base.failures && !negativeBase.failures };
  return { passed: Object.values(criteria).every(Boolean), criteria };
}
function summary(data: Awaited<ReturnType<typeof load>>, weights: number[][]) {
  const totals: Record<string,ReturnType<typeof tally>> = {};
  const details = data.samples.map((s, i) => {
    const r = s.request, g = data.gold[i], raw = choose(s), selected = choose(s, weights);
    const action = (a: Action | null) => a === 0 ? r.copy : a === 1 ? r.optionB : null;
    const options = { copy: r.copy, alignment: r.alignment, lookup: r.lookup, conservative: r.conservative,
      abstain: null, anchorControl: action(r.symbolic), qwen: action(raw), candidate: action(selected) };
    const attainable = same(r.copy, g.answer) || same(r.optionB, g.answer);
    for (const [method, form] of Object.entries(options)) for (const family of ['all', g.family]) {
      const row = totals[[g.panel,family,method].join('/')] ??= tally();
      row.cases++;
      if (attainable) row.attainable++;
      if ((method === 'qwen' || method === 'candidate') && raw === null) { row.failures++; continue; }
      if (!form) { row.abstained++; continue; }
      row.emitted++;
      if (same(form, g.answer)) {
        row.exact++;
        if (!same(r.copy, g.answer)) row.exactChanged++;
      } else row.wrong++;
      if (g.panel === 'unrelated') row.unsupported++;
    }
    return { id:r.id, family:g.family, concept:g.concept, panel:g.panel, donor:r.copy, aligned:r.optionB,
      attested:g.answer, raw, candidate:selected, anchorControl:r.symbolic, attainable };
  });
  const ratios = Object.fromEntries(Object.entries(totals).map(([key, row]) => [key, { ...row,
    coverage: row.emitted/row.cases, precision: row.emitted ? row.exact/row.emitted : null, usefulCoverage: row.exact/row.cases }]));
  const pick = (key: string) => totals[key];
  const rows = data.bundle.rows;
  return { cases: details, report: { traceSha256:data.sha, goldSha256:data.goldSha,
    counts: ratios, resources: { scheduled: rows.length, completed: rows.filter(r => !r.failure).length,
      promptTokens: rows.reduce((n,r) => n+(r.inputTokens?.length ?? 0),0),
      outputTokens: rows.reduce((n,r) => n+(r.response?.tokens_predicted ?? 0),0),
      elapsedMs: rows.reduce((n,r) => n+r.elapsedMs,0) },
    gate: passes(pick('related/all/candidate'),pick('related/all/qwen'),pick('related/all/copy'),
      pick('unrelated/all/candidate'),pick('unrelated/all/qwen')) } };
}
async function output(name: string, bytes: string, verify: boolean) {
  const file = path.join(evidence, name);
  if (verify) {
    if (await readFile(file,'utf8') !== bytes) throw new Error('Replay differs in ' + name);
  } else await writeFile(file, bytes, {flag:'wx'});
}
export async function report(mode: 'seal'|'score'|'verify') {
  await materialize(true);
  const train = await load('train');
  const labels = train.gold.map(g => g.target!);
  const weights = fit(train.samples, labels);
  const trained = { format:'r3-additive-policy-v1', base:train.runtime, trainingSha256:train.sha,
    labelSha256:train.goldSha, recipe:{ examples:48, updates:600, rate:0.4, l2:0.02, temperatureDivisor:4 }, weights };
  const head = pretty(trained);
  await output('head.json',head, mode !== 'seal');
  const dev = await load('development');
  if (JSON.stringify(dev.runtime)!==JSON.stringify(train.runtime)) throw new Error('Development runtime changed');
  const d = summary(dev, weights);
  await output('development.json',pretty(d.report),mode !== 'seal');
  await output('development.cases.jsonl',lines(d.cases),mode !== 'seal');
  if (mode === 'seal') { console.log('Fitted and sealed the 24 coefficients with development results.'); return; }
  const held = await load('reserved');
  if (JSON.stringify(held.runtime)!==JSON.stringify(train.runtime) || held.bundle.meta.candidateSha256 !== hash(head))
    throw new Error('Reserve differs from the sealed candidate or runtime');
  const result = summary(held, weights);
  await output('reserved.json',pretty(result.report),mode === 'verify');
  await output('reserved.cases.jsonl',lines(result.cases),mode === 'verify');
  console.log('Verified 48 training, 24 development and ' + held.gold.length + ' reserved cases. Candidate passed: ' + result.report.gate.passed);
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const mode = process.argv[2];
  if (mode !== 'seal' && mode !== 'score' && mode !== 'verify') throw new Error('Expected seal, score or verify');
  await report(mode);
}
