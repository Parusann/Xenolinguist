import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';
import { lookup } from './baselines.js';
import { productStudy } from './product.js';
import { scoreEpisode } from './score.js';
import { digest } from './corpus.js';
import { arms, conditions, counts, developmentCases, grade, requestFor, schedule, type Arm, type Condition } from './r1.js';
import { experimentIdentity, jsonFile, runtimeSeal, verifyRow, type Row } from './r1-capture.js';

type Bundle = { manifest: { inputs: Record<string, unknown>; commit: string; started: string };
  preloads: { index: number; model: string; elapsedMs: number; loaded: { models: { name: string; digest: string; size_vram: number }[] } }[];
  records: Row[] };
type PairCounts = ReturnType<typeof counts>;
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const lines = async (name: string) => (await readFile(name, 'utf8')).trimEnd().split('\n').map(l => JSON.parse(l));
const pretty = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
const useful = (left: PairCounts, right: PairCounts) =>
  right.exact >= left.exact + 2 && right.unsupported <= left.unsupported && right.failures <= left.failures;

export async function analyze(bundle: Bundle, verifyCaptureSource: boolean) {
  const cases = developmentCases(), cells = schedule(cases), byId = new Map(cases.map(e => [e.learner.id, e]));
  const seal = await runtimeSeal();
  // Capture requires byte-equivalent sources. Future offline replays can verify the same
  // requests and decisions after unrelated changes to a module used during inference.
  const expected = { format: 'r1-development-v1', seal,
    code: verifyCaptureSource ? await experimentIdentity() : bundle.manifest.inputs.code,
    cases: digest(cases), schedule: digest(cells) };
  if (digest(bundle.manifest.inputs) !== digest(expected) || !/^[0-9a-f]{40}$/.test(bundle.manifest.commit) ||
      bundle.records.length !== cells.length) throw new Error('Unrecognized run identity or incomplete schedule');
  for (const [i, p] of bundle.preloads.entries()) {
    const cell = cells[p.index];
    if (!cell || !Number.isFinite(p.elapsedMs) || p.elapsedMs < 0 || (i > 0 && p.index <= bundle.preloads[i - 1].index) ||
        p.model !== seal[cell.arm].name || !p.loaded.models.some(m => m.name === p.model && m.digest === seal[cell.arm].digest)) {
      throw new Error('Invalid preload accounting');
    }
  }
  for (const [i, cell] of cells.entries()) {
    if ((i === 0 || cell.arm !== cells[i - 1].arm) && !bundle.preloads.some(p => p.index === i)) throw new Error('Missing model preload');
  }
  const items = bundle.records.flatMap((row, i) => {
    const cell = cells[i], episode = byId.get(cell.episodeId)!;
    verifyRow(row, cell, requestFor(episode, cell.condition), seal[cell.arm].name);
    return grade(episode, cell.condition, row.capture).map(item => ({ ...item, ...cell, lineage: episode.provenance.lineage,
      set: cell.episodeId.endsWith('-copy') ? 'copy' : 'original', key: cell.episodeId + '/' + item.id }));
  });
  function selected(arm: Arm, pass: number, condition: Condition, set: string) {
    return items.filter(i => i.arm === arm && i.pass === pass && i.condition === condition && i.set === set);
  }
  const groups = arms.flatMap(arm => [1, 2].flatMap(pass => conditions.flatMap(condition =>
    ['original', 'copy'].map(set => {
      const rows = selected(arm, pass, condition, set);
      return { arm, pass, condition, set, ...counts(rows),
        ambiguityCorrect: rows.filter(i => i.truth.status === 'ambiguous' && i.correct).length,
        insufficientCorrect: rows.filter(i => i.truth.status === 'insufficient' && i.correct).length,
        assertions: rows.filter(i => ['answer', 'alternatives'].includes(i.decision.kind)).length };
    }))));
  function group(arm: Arm, pass: number, condition: Condition) {
    return groups.find(g => g.arm === arm && g.pass === pass && g.condition === condition && g.set === 'original')!;
  }
  function decisionKey(item: typeof items[number]) {
    const d = item.decision;
    return 'values' in d ? JSON.stringify([d.kind, d.values.map(a => JSON.stringify(a)).sort()]) : JSON.stringify(d);
  }
  const repeatability = arms.flatMap(arm => conditions.flatMap(condition => ['original', 'copy'].map(set => {
    const first = selected(arm, 1, condition, set), second = selected(arm, 2, condition, set);
    const keys = new Map(first.map(i => [i.key, decisionKey(i)]));
    return { arm, condition, set, decisions: first.length,
      different: second.filter(i => keys.get(i.key) !== decisionKey(i)).map(i => i.key) };
  })));
  const contrasts = arms.flatMap(arm => conditions.slice(1).flatMap((right, i) => ['original', 'copy'].map(set => {
    const left = conditions[i];
    const transitions = [1, 2].map(pass => {
      const from = new Map(selected(arm, pass, left, set).map(item => [item.key, decisionKey(item)]));
      return new Map(selected(arm, pass, right, set).flatMap(item => {
        const before = from.get(item.key)!, after = decisionKey(item);
        return before === after ? [] : [[item.key, JSON.stringify([before, after])] as const];
      }));
    });
    const repeatedChanges = [...transitions[0]].filter(([key, change]) => transitions[1].get(key) === change).map(([key]) => key);
    return { arm, left, right, set, changedPerPass: transitions.map(m => m.size), repeatedChanges,
      useful: set === 'original' ? [1, 2].every(pass => useful(group(arm, pass, left), group(arm, pass, right))) : null };
  })));
  const balance = conditions.slice(1).find(condition => [1, 2].every(pass =>
    useful(group('base', pass, 'schema'), group('base', pass, condition)) &&
    group('base', pass, condition).exact >= group('candidate', pass, condition).exact + 2)) ?? null;
  const resources = arms.map(arm => {
    const records = bundle.records.filter(row => row.cell.arm === arm);
    const bodies = records.flatMap(row => 'body' in row.capture ? [row.capture.body] : []);
    return { arm, calls: records.length, responses: bodies.length,
      elapsedMs: records.reduce((n, r) => n + r.elapsedMs, 0),
      promptTokens: bodies.reduce((n, b) => n + (b.prompt_eval_count ?? 0), 0),
      outputTokens: bodies.reduce((n, b) => n + (b.eval_count ?? 0), 0),
      preloadMs: bundle.preloads.filter(p => p.model === seal[arm].name).reduce((n, p) => n + p.elapsedMs, 0) };
  });
  const symbolic = productStudy().rows.flatMap(r => r.scores);
  const lookupScores = cases.filter(e => e.learner.id.endsWith('-copy')).flatMap(e =>
    scoreEpisode(e, { status: 'complete', response: lookup(e.learner) }));
  const controls = { symbolicOriginal: { correct: symbolic.filter(s => s.success).length, total: symbolic.length },
    directLookup: { correct: lookupScores.filter(s => s.success).length, total: lookupScores.length } };
  if (controls.symbolicOriginal.correct !== 32 || controls.directLookup.correct !== 16) throw new Error('Positive controls failed');
  const summary = { format: 'r1-results-v1', captureCommit: bundle.manifest.commit,
    calls: bundle.records.length, controls, groups, repeatability, contrasts, balanceCondition: balance, resources };
  // One row per case with both passes side by side. JSON-encode arrays to preserve alternatives.
  const cellValue = (v: string) => '"' + v.replaceAll('"', '""') + '"';
  const columns = arms.flatMap(arm => conditions.flatMap(condition => [1, 2].map(pass => ({ arm, condition, pass }))));
  const table = [['set', 'lineage', 'episode', 'challenge', 'truth status', 'acceptable',
    ...columns.map(c => [c.arm, c.condition, c.pass].join('/'))]];
  for (const episode of cases) for (const t of episode.truth) {
    const predictions = columns.map(c => items.find(i => i.episodeId === episode.learner.id && i.id === t.id &&
      i.arm === c.arm && i.condition === c.condition && i.pass === c.pass)!);
    table.push([predictions[0].set, episode.provenance.lineage, episode.learner.id, t.id, t.status,
      JSON.stringify(t.acceptable), ...predictions.map(i => {
        const d = i.decision;
        return 'values' in d ? d.kind + ' ' + JSON.stringify(d.values) : 'reason' in d ? d.kind + ' ' + d.reason : d.kind;
      })]);
  }
  return { summary, csv: table.map(r => r.map(cellValue).join(',')).join('\n') + '\n' };
}

export async function retain(capture: string, output: string) {
  const bundle = { manifest: await jsonFile(path.join(capture, 'manifest.json')),
    preloads: await lines(path.join(capture, 'preloads.jsonl')), records: await lines(path.join(capture, 'records.jsonl')) };
  const { summary, csv } = await analyze(bundle, true);
  const archive = gzipSync(Buffer.from(JSON.stringify(bundle)), { level: 9 });
  await mkdir(output, { recursive: true });
  await writeFile(path.join(output, 'capture.json.gz'), archive, { flag: 'wx' });
  await writeFile(path.join(output, 'summary.json'), pretty({ archiveSha256: hash(archive), ...summary }), { flag: 'wx' });
  await writeFile(path.join(output, 'decisions.csv'), csv, { flag: 'wx' });
}

export async function replay(output: string) {
  const archive = await readFile(path.join(output, 'capture.json.gz'));
  const recorded = await jsonFile(path.join(output, 'summary.json'));
  if (hash(archive) !== recorded.archiveSha256) throw new Error('Archive hash mismatch');
  const { summary, csv } = await analyze(JSON.parse(gunzipSync(archive, { maxOutputLength: 32 * 1024 * 1024 }).toString('utf8')), false);
  if (digest({ archiveSha256: hash(archive), ...summary }) !== digest(recorded) ||
      (await readFile(path.join(output, 'decisions.csv'), 'utf8')).replaceAll('\r\n', '\n') !== csv) throw new Error('Replay mismatch');
  return summary;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const [mode, first, second] = process.argv.slice(2);
  if (!first || !(mode === 'retain' && second || mode === 'verify' && !second)) throw new Error('Use retain <capture> <output> or verify <output>');
  (mode === 'retain' ? retain(first, second) : replay(first).then(s => console.log('Replayed ' + s.calls + ' calls without inference.')))
    .catch(e => { console.error(e); process.exitCode = 1; });
}
