import { expect, it } from 'vitest';
import { diagnose, spells } from './observation-limits.js';

it('distinguishes impossible outputs from unseen substitutions and deletions', () => {
  expect(spells(['a'], ['a', 'a'])).toBe(false);
  expect(spells(['a', 'a'], ['x', 'y'])).toBe(false);
  expect(spells(['a', 'a'], ['a'])).toBe(false);
  expect(spells(['a', 'b', 'a'], ['c'])).toBe(true);
  const rules = new Map<string, Set<string | null>>([['b', new Set(['c'])]]);
  expect(spells(['a', 'b', 'a'], ['c'], rules)).toBe(false);
  rules.set('a', new Set([null]));
  expect(spells(['a', 'b', 'a'], ['c'], rules)).toBe(true);
  expect(spells(['a'], ['a'], new Map())).toBe(true);
});

it('enumerates unordered pairs while preserving both starter words', () => {
  const anchors = ['ax', 'by', 'pc', 'pd', 'pc'].map(([source, target], i) =>
    ({ id: String(i), source: [source], target: [target] }));
  const trial = { id: 'q', query: ['a', 'b', 'p'], anchors };
  expect(diagnose(trial, ['x', 'y', 'c'])).toMatchObject({ pairs: 3, hits: 1, possible: true, supported: true });
  expect(diagnose(trial, ['x', 'y', 'd'])).toMatchObject({ hits: 0, supported: true });
  expect(diagnose(trial, ['x', 'y', 'k'])).toMatchObject({ hits: 0, possible: true, supported: false });
});
