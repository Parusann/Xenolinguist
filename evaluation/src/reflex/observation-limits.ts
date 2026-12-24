/** Post-hoc diagnostics. This module reads answers and is never imported by the selection experiment. */
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { alignUnits } from '../../../engine/src/comparison/alignment.js';
import { jsonLines, loadInputs, predict, sha, type Anchor } from './predict.js';
import type { Scored, Trial } from './observation.js';

type Mapping = Map<string, Set<string | null>>;

function observed(anchors: Anchor[]) {
  const allowed: Mapping = new Map();
  const budget = { deadline: performance.now() + 5000, usedCells: 0, maxCells: 250000 };
  for (const anchor of anchors) {
    for (const { source, target } of alignUnits(anchor.source, anchor.target, budget).steps) {
      if (source === null) continue;
      const options = allowed.get(source) ?? new Set<string | null>();
      options.add(target);
      allowed.set(source, options);
    }
  }
  return allowed;
}

/** Relax voting. A token can always copy, and repeated occurrences must use the same assignment. */
export function spells(query: string[], answer: string[], allowed?: Mapping) {
  const assignments = new Map<string, string | null>();
  function visit(i: number, j: number): boolean {
    if (answer.length - j > query.length - i) return false;
    if (i === query.length) return j === answer.length;
    const token = query[i], prior = assignments.get(token);
    if (prior !== undefined) {
      return prior === null ? visit(i + 1, j) : prior === answer[j] && visit(i + 1, j + 1);
    }
    // Only the next answer token or a deletion can extend this prefix.
    for (const value of j < answer.length ? [answer[j], null] : [null]) {
      if (allowed && token !== value && !allowed.get(token)?.has(value)) continue;
      assignments.set(token, value);
      const matches = visit(i + 1, j + Number(value !== null));
      assignments.delete(token);
      if (matches) return true;
    }
    return false;
  }
  return visit(0, 0);
}

export function diagnose({ id, query, anchors }: Trial, answer: string[]) {
  const possible = spells(query, answer);
  const supported = possible && spells(query, answer, observed(anchors));
  let pairs = 0, hits = 0;
  for (let i = 2; i < anchors.length; i++) {
    for (let j = i + 1; j < anchors.length; j++) {
      const result = predict(query, [anchors[0], anchors[1], anchors[i], anchors[j]]).decisions.alignment;
      if (result.status === 'failure') throw new Error('Incomplete pair replay for ' + id);
      pairs++;
      if (result.status === 'emit' && JSON.stringify(result.units) === JSON.stringify(answer)) hits++;
    }
  }
  if (hits && !supported) throw new Error('Inconsistent mapping bound for ' + id);
  return { id, pairs, hits, possible, supported };
}

async function main() {
  const mode = process.argv[2];
  if (process.argv.length !== 3 || !['record', 'verify'].includes(mode)) throw new Error('Use observation-limits.ts record|verify');
  const folder = new URL('../../../docs/verification/r5-observation/', import.meta.url);
  const bytes = await readFile(new URL('cases.jsonl', folder));
  if (sha(bytes) !== 'a312cf62fd3381f39fd1f5fbbdb4133089698ec43a53c80dd3d0fb5e424ac09d') throw new Error('R5 cases changed');
  const { pairs, queries } = await loadInputs('development');
  const schedule = new Map(queries.filter(q => q.anchorLimit === 48).map(q => [q.id, q]));
  const rows = jsonLines<Scored>(bytes).filter(row => row.panel === 'related');
  const limits = rows.map(({ id, answer }) => {
    const q = schedule.get(id), anchors = q && pairs.get(q.pairId);
    if (!q || !anchors) throw new Error('Missing R5 context ' + id);
    return diagnose({ id, query: q.source, anchors }, answer);
  });
  const url = new URL('limits.json', folder);
  const content = JSON.stringify(limits, null, 2) + '\n';
  if (mode === 'record') await writeFile(url, content, { flag: 'wx' });
  else if (!(await readFile(url)).equals(Buffer.from(content))) throw new Error('R5 limits differ');
  console.log('R5 diagnostic', { pairs: limits.reduce((n, r) => n + r.pairs, 0),
    attainable: limits.filter(r => r.hits).length, possible: limits.filter(r => r.possible).length,
    supported: limits.filter(r => r.supported).length });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) void main();
