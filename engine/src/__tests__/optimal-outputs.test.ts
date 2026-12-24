import { describe, expect, it } from 'vitest';
import { optimalOutputs } from '../comparison/optimal-outputs.js';

// Enumerate complete edit paths only for the tiny exhaustive oracle.
function enumerate(source: string[], target: string[]) {
  let best = Infinity;
  const outputs = source.map(() => new Set<string | null>());
  const path: (string | null)[] = [];
  function visit(i: number, j: number, cost: number) {
    if (i === source.length && j === target.length) {
      if (cost < best) {
        best = cost;
        outputs.forEach(set => set.clear());
      }
      if (cost === best) path.forEach((unit, index) => outputs[index].add(unit));
      return;
    }
    if (i < source.length) {
      path[i] = null;
      visit(i + 1, j, cost + 1);
      if (j < target.length) {
        path[i] = target[j];
        visit(i + 1, j + 1, cost + Number(source[i] !== target[j]));
      }
    }
    if (j < target.length) visit(i, j + 1, cost + 1);
  }
  visit(0, 0, 0);
  return outputs;
}

describe('possible outputs of optimal edit paths', () => {
  it('agrees with all edit paths for every pair of binary words up to length four', () => {
    const words = Array.from({ length: 31 }, (_, i) => [...(i + 1).toString(2).slice(1)]);
    for (const a of words) for (const b of words) {
      const actual = optimalOutputs(a, b);
      expect(actual.map(values => new Set(values)), a.join('') + ' → ' + b.join('')).toEqual(enumerate(a, b));
    }
  });

  it('distinguishes tied paths with identical outputs from competing deletions', () => {
    expect(optimalOutputs(['a'], ['a', 'a'])).toEqual([['a']]);
    expect(optimalOutputs(['a', 'a'], ['a'])).toEqual([['a', null], ['a', null]]);
    expect(optimalOutputs(['a', 'b'], ['b', 'a'])).toEqual([['b', 'a', null], ['b', 'a', null]]);
  });

  it('keeps multi-character tokens intact across insertions, substitutions and empty inputs', () => {
    expect(optimalOutputs(['tʃ', 'aː', 'tʃ'], ['m', 'tʃ', 'aː', 'dʒ'])).toEqual([['tʃ'], ['aː'], ['dʒ']]);
    expect(optimalOutputs([], ['a'])).toEqual([]);
    expect(optimalOutputs(['a', 'b'], [])).toEqual([[null], [null]]);
  });

  it('handles combinatorially many equal paths at the form bound and refuses longer inputs', () => {
    const full = Array<string>(96).fill('a'), half = full.slice(48);
    expect(optimalOutputs(full, half)).toEqual(full.map(() => ['a', null]));
    expect(optimalOutputs(half, full)).toEqual(half.map(() => ['a']));
    expect(() => optimalOutputs([...full, 'b'], [])).toThrow(RangeError);
    expect(() => optimalOutputs([], [...full, 'b'])).toThrow(RangeError);
  });
});
