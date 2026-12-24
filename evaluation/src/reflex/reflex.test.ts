import { expect, it } from 'vitest';
import { predict, type Anchor } from './predict.js';
import { addCase, distance } from './score.js';

const pairs = (rows: [string, string][]): Anchor[] => rows.map(([a, b], i) => ({ id: 'a' + i, source: [...a], target: [...b] }));
it('uses distinct anchors for changes and abstains when a required correspondence lacks support', () => {
  const anchors = pairs([['pa','ba'], ['pi','bi'], ['pu','bu']]);
  const decision = predict(['p'], anchors).decisions;
  expect(decision.alignment).toEqual({ status: 'emit', units: ['b'] });
  expect(decision.conservative).toEqual(decision.alignment);
  expect(predict(['p'], anchors.slice(0, 2)).decisions.conservative.status).toBe('abstain');
  expect(predict(['p'], [...anchors, ...pairs([['p','d']]).map(a => ({ ...a, id: 'a4' }))]).decisions.conservative.status).toBe('abstain');
});
it('deduplicates votes within an anchor and handles ties, insertions and deletion', () => {
  expect(predict(['p'], pairs([['ppp','bbb'], ['p','d']])).decisions.alignment.status).toBe('abstain');
  expect(predict(['p'], pairs([['p','p'], ['p','b']])).decisions.alignment).toEqual({ status: 'emit', units: ['p'] });
  expect(predict(['p'], pairs([['pa','a']])).decisions.alignment.status).toBe('abstain');
  expect(predict(['a'], pairs([['a','ab']])).decisions.alignment).toEqual({ status: 'emit', units: ['a'] });
  expect(predict(['p'], pairs([['p','b'], ['p','d']])).decisions.lookup.status).toBe('abstain');
});
it('preserves simple baselines if the comparison budget expires', () => {
  const r = predict(['a'], pairs([['a','b']]), 0);
  expect(r.decisions.copy.status).toBe('emit');
  expect(r.decisions.lookup.status).toBe('emit');
  expect(r.decisions.alignment.status).toBe('failure');
  expect(r.decisions.conservative.status).toBe('failure');
});
it('keeps exact forms, abstention and unsupported cross-family emissions distinct', () => {
  const counts = { scheduled: 0, emitted: 0, exact: 0, wrong: 0, abstained: 0, failures: 0, nonCopyTargets: 0,
    exactNonCopy: 0, copyExactLost: 0, unsupportedUnrelatedEmissions: 0, documentedLoanEmissions: 0, editSum: 0 };
  addCase(counts, { status: 'emit', units: ['tʃ'] }, ['k'], ['tʃ'], 'unrelated');
  addCase(counts, { status: 'abstain', reason: 'tie' }, ['a'], ['a'], 'related');
  expect(counts).toMatchObject({ scheduled: 2, emitted: 1, exact: 1, exactNonCopy: 1, copyExactLost: 1,
    unsupportedUnrelatedEmissions: 1, abstained: 1, editSum: 0 });
  expect(distance(['tʃ'], ['t', 'ʃ'])).toBe(2);
});
