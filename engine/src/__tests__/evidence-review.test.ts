import { describe, expect, it } from 'vitest';
import { syntheticComparison } from '../../../evaluation/src/atlas/fixtures.js';
import type { ComparisonReport, EvidencePair } from '../../../shared/schemas/atlas-comparison.js';
import { alignUnits, orthographicUnits } from '../comparison/alignment.js';
import { compareLanguages } from '../comparison/compare.js';
import { reviewEvidence } from '../comparison/review.js';

const align = (a: string[], b: string[]) =>
  alignUnits(a, b, { usedCells: 0, maxCells: 10000, deadline: Infinity });

function pair(id: string, referenceForm: string, queryForm: string): EvidencePair {
  return { concept: id, meaning: id, referenceId: 'r-' + id, queryId: 'q-' + id, referenceForm, queryForm,
    orthographic: align(orthographicUnits(referenceForm), orthographicUnits(queryForm)), phonetic: null };
}

function match(pairs: EvidencePair[], source = 'a', target = source, cited: EvidencePair[] = []) {
  return { pairs, correspondenceBasis: 'orthographic-graphemes' as const, conflicts: [],
    rules: [{ source, target, concepts: cited.map(p => p.concept),
      evidence: cited.map(({ referenceId, queryId }) => ({ referenceId, queryId })) }] };
}

describe('saved Atlas correspondence evidence', () => {
  it('joins both record IDs and keeps repeated occurrences separate from concept support', () => {
    const first = pair('one', 'aba', 'ebe');
    const second = pair('two', 'ac', 'ec');
    const absent = pair('unknown', 'ad', 'ed');
    const other = pair('other', 'ak', 'ik');
    const input = match([first, second, other], 'a', 'e', [first, absent, other]);
    const wrongQuery = { referenceId: first.referenceId, queryId: second.queryId };
    const wrongReference = { referenceId: second.referenceId, queryId: first.queryId };
    input.rules[0].evidence.push(wrongQuery, wrongReference);
    const review = reviewEvidence(input).rules[0];
    expect(review.examples.map(e => [e.pair.concept, e.position, e.verdict])).toEqual([
      ['one', 0, 'cited'], ['one', 2, 'cited'], ['two', 0, 'agrees'], ['other', 0, 'contradicts'],
    ]);
    expect(review.unresolved).toEqual(input.rules[0].evidence.slice(1));
    expect(review.rule?.concepts).toEqual(['one', 'unknown', 'other']);
  });

  it('uses only the selected representation, preserving multicharacter segments and missing pairs', () => {
    const transcribed = pair('one', 'cha', 'ja');
    transcribed.phonetic = align(['tʃ', 'a'], ['dʒ', 'a']);
    const missing = pair('two', 'ca', 'ja');
    const pairs = [transcribed, missing];
    const spelling = reviewEvidence(match(pairs, 'c', 'j')).rules[0];
    expect(spelling.examples.map(e => e.source)).toEqual([['c', 'h', 'a'], ['c', 'a']]);
    const phonetic = reviewEvidence({ ...match(pairs, 'tʃ', 'dʒ', pairs),
      correspondenceBasis: 'declared-phonetic-segments' });
    expect(phonetic.missing).toEqual([missing]);
    expect(phonetic.rules[0].examples).toMatchObject([
      { source: ['tʃ', 'a'], target: ['dʒ', 'a'], outputs: ['dʒ'], position: 0, verdict: 'cited' },
    ]);
    expect(phonetic.rules[0].unresolved).toEqual([{ referenceId: 'r-two', queryId: 'q-two' }]);
    const noFallback = reviewEvidence({ ...match(pairs, 'c', 'j'), correspondenceBasis: 'declared-phonetic-segments' });
    expect(noFallback.rules[0].examples).toEqual([]);
  });

  it('checks excluded positions across tied paths, even when a single saved step looks conclusive', () => {
    const pairs = [pair('repeated', 'aa', 'a'), pair('insert', 'a', 'aa'), pair('other', 'aa', 'b')];
    const result = reviewEvidence(match(pairs, 'a', 'a', pairs));
    expect(result.cells).toBe(18);
    expect(result.rules[0].examples.map(e => [e.reason, e.position, e.outputs, e.verdict])).toEqual([
      ['tie', 0, ['a', null], 'ambiguous'], ['tie', 1, ['a', null], 'ambiguous'],
      ['tie', 0, ['a'], 'agrees'],
      ['tie', 0, ['b', null], 'contradicts'], ['tie', 1, ['b', null], 'contradicts'],
    ]);
    expect(result.rules[0].unresolved).toHaveLength(3);
  });

  it('reconstructs both words separately across gaps and counts deletions at the original position', () => {
    const result = reviewEvidence(match([pair('lost', 'aba', 'ab'), pair('added', 'ab', 'xab')]));
    expect(result.cells).toBe(0);
    expect(result.rules[0].examples).toMatchObject([
      { reason: 'gap', source: ['a', 'b', 'a'], target: ['a', 'b'], position: 0, outputs: ['a'], verdict: 'agrees' },
      { reason: 'gap', position: 2, outputs: [null], verdict: 'contradicts' },
      { reason: 'gap', source: ['a', 'b'], target: ['x', 'a', 'b'], position: 0, outputs: ['a'], verdict: 'agrees' },
    ]);
  });

  it('shows observed conflicts separately from excluded output options without adding a rule', () => {
    const input = match([pair('first', 'ab', 'ab'), pair('second', 'ab', 'eb'), pair('tie', 'aab', 'ab')], 'b');
    const result = reviewEvidence({ ...input, conflicts: [{ source: 'a', targets: ['a', 'e'] }] });
    expect(result.cells).toBe(12);
    expect(result.conflicts[0]).toMatchObject({ rule: null, targets: ['a', 'e'], unresolved: [], examples: [
      { verdict: 'observed', outputs: ['a'] }, { verdict: 'observed', outputs: ['e'] },
      { verdict: 'excluded', outputs: ['a', null] }, { verdict: 'excluded', outputs: ['a', null] },
    ] });
    expect(result.rules[0].examples.at(-1)).toMatchObject({ reason: 'tie', verdict: 'agrees', position: 2 });
  });

  it('bounds pair and unit counts before allocating tie matrices and separates missing evidence', () => {
    const oversized = (count: number, source: string | null, target: string | null) => {
      const item = pair('long' + count, 'a', 'a');
      item.orthographic = { ...item.orthographic, unique: false, steps: Array(count).fill({ source, target }) };
      return item;
    };
    const empty = pair('empty', 'a', '');
    const pastLimit = pair('past-limit', 'aa', 'a');
    const pairs = [oversized(193, 'a', 'a'), oversized(97, 'a', null), oversized(97, null, 'a'), empty,
      pair('limit', 'a'.repeat(96), 'a'.repeat(95)), ...Array.from({ length: 59 }, (_, i) => pair(String(i), 'b', 'b')),
      pastLimit];
    const result = reviewEvidence(match(pairs, 'a', 'a', [pastLimit]));
    expect(result.skipped).toBe(4);
    expect(result.missing).toEqual([empty]);
    expect(result.cells).toBe(97 * 96);
    expect(result.rules[0].examples).toHaveLength(96);
    expect(result.rules[0].unresolved).toEqual([{ referenceId: 'r-past-limit', queryId: 'q-past-limit' }]);
  });

  it('preserves the entire saved report including scores, ranking, controls and proposals', () => {
    const { input, reference, unrelated } = syntheticComparison(17);
    const saved = JSON.stringify(compareLanguages(input, [unrelated, reference]));
    const report: ComparisonReport = JSON.parse(saved);
    expect(report.matches[0]).toMatchObject({ languageId: 'related', systematicSupport: 1 });
    expect(report.matches[0].proposals).toHaveLength(6);
    const reviews = report.matches.map(reviewEvidence);
    expect(reviews[0].rules.length).toBeGreaterThan(0);
    for (const rule of reviews[0].rules) {
      expect(rule.unresolved).toEqual([]);
      const concepts = new Set(rule.examples.filter(e => e.verdict === 'cited').map(e => e.pair.concept));
      expect([...concepts].sort()).toEqual(rule.rule?.concepts);
    }
    expect(JSON.stringify(report)).toBe(saved);
  });
});
