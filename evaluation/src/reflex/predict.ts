import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { alignUnits, ComparisonLimitError, type Alignment } from '../../../engine/src/comparison/alignment.js';
import { correspondenceModel, proposeForm } from '../../../engine/src/comparison/correspondences.js';

export const fixture = fileURLToPath(new URL('../../fixtures/reflex-v1/', import.meta.url));
export const methods = ['copy', 'lookup', 'alignment', 'conservative'] as const;
export type Method = typeof methods[number];
export type Anchor = { id: string; source: string[]; target: string[] };
export type Query = { id: string; pairId: string; source: string[]; anchorLimit: number };
type Pair = { pairId: string; anchors: Anchor[] };
export type Decision = { status: 'emit'; units: string[] } | { status: 'abstain' | 'failure'; reason: string };
export type Prediction = { id: string; cells: number; decisions: Record<Method, Decision> };
export type Split = 'development' | 'reserved';
export const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
export const isSplit = (s: string): s is Split => s === 'development' || s === 'reserved';
export const jsonLines = <T>(bytes: Buffer): T[] => bytes.toString('utf8').trimEnd().split('\n').map(s => JSON.parse(s));
const emit = (units: string[]): Decision => ({ status: 'emit', units });
const abstain = (reason: string): Decision => ({ status: 'abstain', reason });
const equal = (a: string[], b: string[]) => a.length === b.length && a.every((u, i) => u === b[i]);

function lookup(source: string[], anchors: Anchor[]): Decision {
  const matches = anchors.filter(a => equal(a.source, source));
  if (!matches.length) return abstain('no matching anchor');
  return matches.every(a => equal(a.target, matches[0].target)) ? emit(matches[0].target) : abstain('conflicting matching anchors');
}

/** Preserve deletion positions for per-token comparisons. A whole-case null is a tie. */
export function pluralityPositions(source: string[], alignments: Alignment[]): (string | null)[] | null {
  const counts = new Map<string, Map<string | null, number>>();
  for (const alignment of alignments) {
    const seen = new Set<string>();
    for (const step of alignment.steps) {
      if (step.source === null) continue;
      const key = JSON.stringify([step.source, step.target]);
      if (seen.has(key)) continue;
      seen.add(key);
      const targets = counts.get(step.source) ?? new Map<string | null, number>();
      targets.set(step.target, (targets.get(step.target) ?? 0) + 1);
      counts.set(step.source, targets);
    }
  }
  const result: (string | null)[] = [];
  for (const token of source) {
    const votes = counts.get(token);
    if (!votes) { result.push(token); continue; }
    const best = Math.max(...votes.values());
    const winners = [...votes.keys()].filter(k => votes.get(k) === best);
    if (winners.length > 1 && !winners.includes(token)) return null;
    result.push(winners.length === 1 ? winners[0] : token);
  }
  return result;
}

function plurality(source: string[], alignments: Alignment[]): Decision {
  const positions = pluralityPositions(source, alignments);
  if (!positions) return abstain('unresolved correspondence tie');
  const result = positions.filter((t): t is string => t !== null);
  return result.length ? emit(result) : abstain('empty mapped form');
}

/** The learner receives exactly one query. Neither a panel label nor another query is visible. */
export function predict(source: string[], anchors: Anchor[], deadline = performance.now() + 5000) {
  const validForm = (f: string[]) => f.length > 0 && f.length <= 48 && f.every(t => typeof t === 'string' && t.length > 0);
  if (!validForm(source) || anchors.length > 48 || anchors.some(a => !validForm(a.source) || !validForm(a.target)) ||
      new Set(anchors.map(a => a.id)).size !== anchors.length) throw new Error('Unexpected benchmark input');
  const budget = { usedCells: 0, maxCells: 250000, deadline };
  const decisions: Record<Method, Decision> = { copy: emit(source), lookup: lookup(source, anchors),
    alignment: abstain('no evidence'), conservative: abstain('no evidence') };
  try {
    const evidence = anchors.map(a => ({ concept: a.id, queryId: a.id, referenceId: a.id,
      alignment: alignUnits(a.source, a.target, budget) }));
    decisions.alignment = plurality(source, evidence.map(e => e.alignment));
    const model = correspondenceModel(evidence);
    const form = proposeForm(source, model);
    decisions.conservative = form ? emit(form) : abstain(model.fitsAllAnchors ? 'insufficient rule coverage' : 'inconsistent or gapped anchors');
    if (performance.now() >= deadline) throw new ComparisonLimitError('Case deadline reached');
  } catch (error) {
    if (!(error instanceof ComparisonLimitError)) throw error;
    decisions.alignment = decisions.conservative = { status: 'failure', reason: 'alignment budget exceeded' };
  }
  return { cells: budget.usedCells, decisions };
}

export async function loadInputs(split: Split) {
  const bytes = await readFile(path.join(fixture, split + '.inputs.jsonl'));
  const manifest = JSON.parse(await readFile(path.join(fixture, 'manifest.json'), 'utf8'));
  if (sha(bytes) !== manifest.splits[split].sha256.inputs) throw new Error('Learner bytes differ from freeze');
  const pairs = new Map<string, Anchor[]>(), queries: Query[] = [];
  for (const row of jsonLines<Pair | Query>(bytes)) {
    if ('anchors' in row) {
      if (pairs.has(row.pairId)) throw new Error('Duplicate pair');
      pairs.set(row.pairId, row.anchors.map(({ id, source, target }) => ({ id, source, target })));
    } else queries.push(row);
  }
  if (queries.length !== manifest.splits[split].cases || new Set(queries.map(q => q.id)).size !== queries.length) throw new Error('Query schedule changed');
  return { pairs, queries };
}

export async function run(split: Split) {
  const { pairs, queries } = await loadInputs(split);
  return queries.map(q => {
    const anchors = pairs.get(q.pairId);
    if (!anchors || ![2, 48].includes(q.anchorLimit)) throw new Error('Missing comparison context');
    return { id: q.id, ...predict(q.source, anchors.slice(0, q.anchorLimit)) };
  });
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const [split, output] = process.argv.slice(2);
  if (!isSplit(split) || !output || process.argv.length !== 4) throw new Error('Use predict.ts development|reserved <new-predictions.gz>');
  const start = performance.now();
  const results = await run(split);
  const elapsedMs = performance.now() - start;
  const bytes = Buffer.from(results.map(r => JSON.stringify(r) + '\n').join(''));
  await writeFile(output, gzipSync(bytes, { level: 9 }), { flag: 'wx' });
  console.log(JSON.stringify({ split, cases: results.length, predictionsSha256: sha(bytes), elapsedMs,
    peakProcessRssKiB: process.resourceUsage().maxRSS, node: process.version, platform: process.platform }));
}
