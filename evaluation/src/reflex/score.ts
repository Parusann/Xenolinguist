import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { fixture, isSplit, jsonLines, loadInputs, methods, sha, type Decision, type Prediction, type Split } from './predict.js';

type Gold = { id: string; family: string; panel: string; concept: string; sourceId: string; targetId: string; answer: string[] };
export function distance(a: string[], b: string[]) {
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 0; i < a.length; i++) {
    const row = [i + 1];
    for (let j = 0; j < b.length; j++)
      row.push(Math.min(last[j + 1] + 1, row[j] + 1, last[j] + Number(a[i] !== b[j])));
    last = row;
  }
  return last[b.length];
}

function emptyCounts() {
  return { scheduled: 0, emitted: 0, exact: 0, wrong: 0, abstained: 0, failures: 0, nonCopyTargets: 0, exactNonCopy: 0,
    copyExactLost: 0, unsupportedUnrelatedEmissions: 0, documentedLoanEmissions: 0, editSum: 0 };
}
type Counts = ReturnType<typeof emptyCounts>;
export function addCase(n: Counts, d: Decision, donor: string[], target: string[], panel: string) {
  n.scheduled++;
  const copyExact = distance(donor, target) === 0;
  if (!copyExact) n.nonCopyTargets++;
  if (d.status !== 'emit') {
    if (d.status === 'abstain') n.abstained++;
    else n.failures++;
    if (copyExact) n.copyExactLost++;
    return;
  }
  if (d.units.length < 1 || d.units.length > 48 || d.units.some(s => !s || typeof s !== 'string')) throw new Error('Invalid emitted form');
  n.emitted++;
  const edit = distance(d.units, target);
  n.editSum += edit;
  if (edit === 0) {
    n.exact++;
    if (!copyExact) n.exactNonCopy++;
  } else {
    n.wrong++;
    if (copyExact) n.copyExactLost++;
  }
  if (panel === 'unrelated') n.unsupportedUnrelatedEmissions++;
  if (panel === 'borrowed') n.documentedLoanEmissions++;
}

const ratio = (n: number, d: number) => d ? n / d : null;
export async function evaluate(split: Split, raw: Buffer) {
  const { queries } = await loadInputs(split);
  const goldBytes = await readFile(path.join(fixture, split + '.gold.jsonl'));
  const manifest = JSON.parse(await readFile(path.join(fixture, 'manifest.json'), 'utf8'));
  if (sha(goldBytes) !== manifest.splits[split].sha256.gold) throw new Error('Scorer key differs from frozen bytes');
  const keys = jsonLines<Gold>(goldBytes), predictions = jsonLines<Prediction>(raw);
  if (predictions.length !== queries.length || keys.length !== queries.length) throw new Error('Incomplete schedule');
  const totals = new Map<string, Counts>();
  const examples = new Map<string, object>();
  let cells = 0, maxCaseCells = 0;
  for (const [i, q] of queries.entries()) {
    const g = keys[i], p = predictions[i];
    if (p.id !== q.id || g.id !== q.id || !Number.isInteger(p.cells) || p.cells < 0 || p.cells > 250000 ||
        Object.keys(p.decisions).sort().join('/') !== [...methods].sort().join('/')) throw new Error('Mismatched case, methods or budget');
    cells += p.cells;
    maxCaseCells = Math.max(maxCaseCells, p.cells);
    for (const method of methods) {
      const d = p.decisions[method];
      if (!['emit', 'abstain', 'failure'].includes(d.status)) throw new Error('Invalid decision');
      for (const family of ['all', g.family]) {
        const key = [g.panel, family, method].join('/');
        const counts = totals.get(key) ?? emptyCounts();
        addCase(counts, d, q.source, g.answer, g.panel);
        totals.set(key, counts);
      }
      if (method === 'alignment' && d.status === 'emit') {
        const exact = distance(d.units, g.answer) === 0;
        const copyExact = distance(q.source, g.answer) === 0;
        const outcome = exact && !copyExact ? 'exact changed form' : !exact ? 'incorrect form' : 'exact copied form';
        const key = [g.family, g.panel, outcome].join('/');
        if (!examples.has(key)) examples.set(key, { caseId: g.id, pair: q.pairId, sourceId: g.sourceId, targetId: g.targetId,
          concepticon: g.concept, source: q.source, prediction: d.units, attested: g.answer });
      }
    }
  }
  const scores = Object.fromEntries([...totals].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, n]) =>
    [key, { ...n, coverage: ratio(n.emitted, n.scheduled), precision: ratio(n.exact, n.emitted),
      exactPerScheduled: ratio(n.exact, n.scheduled), meanEditOnEmitted: ratio(n.editSum, n.emitted) }]));
  return { version: 'r2-reflex-1', split, cases: queries.length, predictionSha256: sha(raw), alignmentCells: cells, maxCaseCells,
    scores, examples: Object.fromEntries(examples) };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const [split, input, output] = process.argv.slice(2);
  if (!isSplit(split) || !input || !output || process.argv.length !== 5) throw new Error('Use score.ts development|reserved <predictions.gz> <new-report.json>');
  const raw = gunzipSync(await readFile(input), { maxOutputLength: 4 * 1024 * 1024 });
  const result = await evaluate(split, raw);
  await writeFile(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  console.log('Scored ' + result.cases + ' scheduled cases.');
}
