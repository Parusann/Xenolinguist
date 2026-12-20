import { expect, it } from 'vitest';
import { observe, report, select, summarize, type Scored } from './observation.js';

it('counts shared query tokens once and discounts them per known donor', () => {
  const choice = select('fixed', ['a', 'b', 'b', 'tʃ'], [['a', 'a', 'b'], ['a']],
    [['tʃ', 'tʃ'], ['a', 'b'], ['t', 'ʃ'], ['a', 'b', 'tʃ']]);
  expect(choice).toEqual({ scores: [6, 5, 0, 11], active: 3, random: 1 });
});

it('uses the seeded random order for ties, including zero overlap', () => {
  const known = [['x'], ['y']];
  expect(select('fixed', ['q'], known, [['a'], ['b'], ['c']])).toEqual({ scores: [0, 0, 0], active: 1, random: 1 });
  expect(select('fixed', ['q'], known, [['q'], ['b'], ['q']])).toMatchObject({ active: 0, random: 1 });
  expect(() => select('fixed', ['q'], known, [])).toThrow();
  expect(() => select('fixed', ['q'], known.slice(1), [['a']])).toThrow();
});

it('keeps targets out of selection and reveals just one example per prediction', () => {
  const run = (last: string) => observe({ id: 'fixed', query: ['p'], anchors:
    [['x', 'x'], ['y', 'y'], ['p', 'b'], ['z', 'z'], ['p', last]].map(([a, b], i) =>
      ({ id: String(i), source: [a], target: [b] })) });
  expect(run('d')).toMatchObject({ active: 0, random: 1, scores: [6, 0, 6], before: ['p'], after: [['b'], ['p'], ['d']] });
  expect(run('f')).toMatchObject({ active: 0, random: 1, scores: [6, 0, 6], before: ['p'], after: [['b'], ['p'], ['f']] });
});

const trial: Scored = { id: 'q', panel: 'related', query: ['p'], answer: ['b'], before: ['p'], after: [['b'], ['p']],
  donors: [['p'], ['x']], scores: [6, 0], active: 0, random: 1 };

it('counts gains, lost answers, unavoidable misses and equal case weights', () => {
  const result = summarize([trial,
    { ...trial, before: ['b'], after: [null, ['x']] },
    { ...trial, before: null, after: [null, ['x']] },
    { ...trial, before: ['b'], after: [['b'], null, ['b']] }]);
  expect(result).toMatchObject({ cases: 4, opportunities: 1, noUsefulOption: 1, atRisk: 2, unavoidableLosses: 1,
    uniformExact: 1.166667, attainableChanges: 2, active: { exact: 2, gains: 1, losses: 1, changed: 2, abstained: 2 },
    random: { exact: 0, wrong: 3, losses: 2, abstained: 1 } });
});

it('counts any control emission as unsupported, even on a coincidental match', () => {
  const result = report([trial, { ...trial, panel: 'unrelated', before: null, after: [['b'], null] }]);
  expect(result.unrelated.active).toMatchObject({ emitted: 1, unsupported: 1, exact: 0, wrong: 0, gains: 0, changed: 0 });
  expect(result.sensitivity.cases).toBe(0);
  expect(result.criteria.limitsUnsupported).toBe(false);
  expect(result.advance).toBe(false);
});

it('requires gains beyond copying and both random controls, and rejects any failed replay', () => {
  const eligible = { ...trial, donors: [['p', 'a'], ['x']] };
  const control: Scored = { ...eligible, panel: 'unrelated', before: null, after: [null, null] };
  expect(report([eligible, control]).advance).toBe(true);
  expect(report([{ ...eligible, query: ['b'] }, control]).advance).toBe(false);
  expect(report([{ ...eligible, after: [['b'], ['p'], 'failure'] }, control]).criteria.complete).toBe(false);
});
