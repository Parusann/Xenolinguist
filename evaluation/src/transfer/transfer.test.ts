import { expect, it } from 'vitest';
import { choose, type Query } from './policy.js';
import { criteria, panel, score, type Label } from './score.js';

function example(firstHits: number, secondHits: number, second: string[] | null = ['b']): Query {
  return { first: ['a'], second, anchors: Array.from({ length: 8 }, (_, i) => ({
    first: [i < firstHits ? 't' : 'x'], second: second && [i < secondHits ? 't' : 'y'], target: ['t'],
  })) };
}

const g: Label = { id: '1', concept: 'c', answer: ['b'], family: 'Turkic', primaryId: 'x',
  secondaryId: 'y', targetId: 'z', panel: 'related', matchedId: '1' };
const p = { id: g.id, ...choose(example(1, 6)) };

it('preserves primary on ties and refuses selective answers with only one donor', () => {
  expect(choose(example(7, 7))).toMatchObject({ useSecond: false, chosen: ['a'], selective: ['a'] });
  expect(choose(example(8, 0, null))).toMatchObject({ useSecond: false, second: ['a'], selective: null });
  expect(choose(example(0, 1))).toMatchObject({ useSecond: true, chosen: ['b'], selective: null });
});

it('requires two calibration hits on agreement and six for a one-token change', () => {
  expect(choose(example(1, 1, ['a'])).selective).toBeNull();
  expect(choose(example(1, 2, ['a'])).selective).toEqual(['a']);
  expect(choose(example(5, 0)).selective).toBeNull();
  expect(p.selective).toEqual(['b']);
  expect(choose(example(0, 6, ['a', 'ts'])).selective).toEqual(['a', 'ts']);
  expect(choose(example(0, 8, ['t', 's'])).selective).toBeNull();
});

it('rejects invalid budgets and inconsistent donor roles', () => {
  const q = example(2, 2);
  expect(() => choose({ ...q, anchors: q.anchors.slice(1) })).toThrow();
  expect(() => choose({ ...q, second: null })).toThrow();
  expect(() => choose({ ...q, first: [] })).toThrow();
});

it('counts each case and records gains, copy losses and abstentions', () => {
  const result = panel([{ p, g }, { p: { ...p, selective: null }, g: { ...g, answer: ['a'] } }]);
  expect(result).toMatchObject({ cases: 2, selectedSecond: 2, switched: 2, gainConcepts: 1,
    chosen: { exact: 1, wrong: 1, gains: 1, losses: 1 }, selective: { abstained: 1, losses: 1 } });
});

it('treats coincidentally correct control emissions as unsupported', () => {
  for (const name of ['mismatch', 'cross'] as const) {
    const result = panel([{ p, g: { ...g, panel: name } }]);
    expect(result.selective).toMatchObject({ exact: 0, wrong: 0, unsupported: 1, gains: 0 });
  }
});

it('checks coverage, precision and negative limits independently of forced choice', () => {
  const main = panel([]);
  main.cases = 50;
  main.gainConcepts = 2;
  main.chosen.exact = 4;
  main.selective.emitted = 5;
  main.selective.exact = 3;
  const group = { related: main, eligible: main, cross: panel([]), mismatch: panel([]) };
  group.cross.selective.unsupported = 1;
  expect(Object.values(criteria(group, { family: group })).every(Boolean)).toBe(true);
  main.first.exact = 4;
  main.cases++;
  main.selective.exact--;
  group.cross.selective.unsupported++;
  expect(Object.values(criteria(group, { family: group })).some(Boolean)).toBe(false);
});

it('rejects missing, duplicate, misordered and undersized data', () => {
  expect(() => score([p], [])).toThrow(/Incomplete/);
  expect(() => score([p, p], [g, g])).toThrow(/duplicate/);
  expect(() => score([{ ...p, id: '2' }], [g])).toThrow(/order/);
  expect(() => score([p], [g])).toThrow(/minimum/);
});
