import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { alignUnits, orthographicUnits } from '../../../engine/src/comparison/alignment.js';
import { correspondenceModel } from '../../../engine/src/comparison/correspondences.js';
import { reviewEvidence, type Review } from '../../../engine/src/comparison/review.js';
import type { EvidencePair } from '../../../shared/schemas/atlas-comparison.js';
import { jsonLines } from '../reflex/predict.js';
import type { Input } from './policy.js';
import type { Label } from './score.js';

type Metadata = Pick<Label, 'id' | 'matchedId' | 'panel'> & {
  sourceId: string; targetId: string;
  calibration: { sourceConcept: string; sourceRecord: string; targetRecord: string }[];
};
const fixture = new URL('../../fixtures/position-v1/', import.meta.url);
const counts = () => ({ cases: 0, pairs: 0, included: 0, gap: 0, tie: 0, identity: 0, change: 0, conflicts: 0, explained: 0 });

function exclusion({ examples }: Review) {
  const omitted = examples.filter(e => e.reason !== 'included');
  if (omitted.some(e => e.verdict === 'contradicts')) return 'contradicts';
  if (omitted.some(e => e.verdict === 'ambiguous')) return 'ambiguous';
  return omitted.length ? 'agrees' : 'absent';
}

it('reproduces the R11 evidence inventory and both excluded counterexamples from R10 calibration alone', () => {
  const inputs = jsonLines<Pick<Input, 'id' | 'anchors'>>(readFileSync(new URL('inputs.jsonl', fixture)));
  const labels = jsonLines<Metadata>(readFileSync(new URL('gold.jsonl', fixture)));
  expect(inputs.map(q => q.id)).toEqual(labels.map(g => g.id));
  // Keep one related calibration list per direction and the controls linked to that list.
  const lowest = new Map<string, string>();
  for (const g of labels) if (g.panel === 'related') {
    const key = JSON.stringify([g.sourceId, g.targetId]);
    const previous = lowest.get(key);
    if (!previous || g.id < previous) lowest.set(key, g.id);
  }
  const primary = new Set(lowest.values());
  const totals = { related: counts(), rotated: counts(), cross: counts() };
  const identities = { absent: 0, agrees: 0, ambiguous: 0, contradicts: 0 };
  const changes: Review[] = [];
  labels.forEach((g, index) => {
    if (!primary.has(g.matchedId)) return;
    const sum = totals[g.panel];
    sum.cases++;
    const budget = { deadline: performance.now() + 5000, usedCells: 0, maxCells: 250000 };
    const pairs = inputs[index].anchors.map(({ source, target }, i): EvidencePair => {
      const { sourceConcept, sourceRecord, targetRecord } = g.calibration[i];
      const referenceForm = source.join(''), queryForm = target.join('');
      const phonetic = alignUnits(source, target, budget);
      sum.pairs++;
      sum[!phonetic.unique ? 'tie' : phonetic.steps.some(s => s.source === null || s.target === null) ? 'gap' : 'included']++;
      return { concept: sourceConcept, meaning: sourceConcept, referenceId: sourceRecord, queryId: targetRecord,
        referenceForm, queryForm, phonetic, orthographic: alignUnits(orthographicUnits(referenceForm), orthographicUnits(queryForm), budget) };
    });
    const model = correspondenceModel(pairs.map(p => ({ ...p, alignment: p.phonetic! })));
    const review = reviewEvidence({ ...model, pairs, correspondenceBasis: 'declared-phonetic-segments' });
    expect(review.missing.length + review.skipped).toBe(0);
    sum.explained += model.consistentConcepts;
    sum.conflicts += review.conflicts.length;
    for (const conflict of review.conflicts) {
      const observed = conflict.examples.filter(e => e.verdict === 'observed').flatMap(e => e.outputs);
      expect([...new Set(observed)].sort()).toEqual(conflict.targets);
    }
    for (const item of review.rules) {
      expect(item.unresolved).toEqual([]);
      if (item.source === item.targets[0]) {
        sum.identity++;
        if (g.panel === 'related') identities[exclusion(item)]++;
      } else {
        sum.change++;
        if (g.panel === 'related') changes.push(item);
      }
    }
  });
  expect(totals).toEqual({
    related: { cases: 73, pairs: 1240, included: 862, gap: 155, tie: 223, identity: 393, change: 2, conflicts: 152, explained: 120 },
    rotated: { cases: 73, pairs: 1240, included: 224, gap: 114, tie: 902, identity: 2, change: 0, conflicts: 199, explained: 0 },
    cross: { cases: 69, pairs: 1005, included: 78, gap: 76, tie: 851, identity: 0, change: 0, conflicts: 60, explained: 0 },
  });
  expect(identities).toEqual({ absent: 185, agrees: 105, ambiguous: 15, contradicts: 88 });
  for (const item of changes) {
    expect(item.examples.filter(e => e.verdict === 'cited').map(e => e.pair.concept).sort())
      .toEqual(['1485', '1758', '2279', '2458']);
    expect(exclusion(item)).toBe('contradicts');
  }
  const exceptions = changes.flatMap(item => item.examples.filter(e => e.reason !== 'included')
    .map(e => [item.source, item.targets[0], e.pair.referenceId, e.reason, e.position, [...e.outputs].sort()]));
  expect(exceptions).toEqual(expect.arrayContaining([
    ['ʈ', 'ɖ', 'pama/Kariyarra-28_ankle-1', 'tie', 2, ['k', 'u']],
    ['ɖ', 'ʈ', 'pama/Ngarluma-23_again-1', 'gap', 2, ['ɖ']],
  ]));
  expect(exceptions).toHaveLength(2);
});
