import { expect, it } from 'vitest';
import { propose, type Prediction } from './policy.js';
import { score, targets, type Label } from './score.js';

const change = propose({ source: [...'aba'], anchors: [
  { source: [...'ac'], target: [...'ec'] }, { source: [...'da'], target: [...'da'] },
] });
const unchanged = propose({ source: [...'aba'], anchors: [] });

function study() {
  const labels: Label[] = [], predictions: Prediction[] = [];
  for (let i = 0; i < 50; i++) {
    const matchedId = 'related' + i;
    for (const panel of ['related', 'cross', 'rotated'] as const) {
      const id = panel + i;
      labels.push({ id, matchedId, panel, concept: String(i), family: i % 2 ? 'A' : 'B',
        answer: panel === 'cross' ? null : [...(i < 5 ? 'eba' : 'aba')] });
      predictions.push({ id, ...(panel === 'related' && i < 5 ? change : unchanged) });
    }
  }
  return { predictions, labels };
}

it('distinguishes alignment ties from uncertainty about the output at one position', () => {
  expect(targets(['a', 'a'], ['a'])).toEqual([new Set(['a', null]), new Set(['a', null])]);
  expect(targets(['a'], ['a', 'a'])).toEqual([new Set(['a'])]);
  expect(targets([...'aba'], [...'eba'])).toEqual([new Set(['e']), new Set(['b']), new Set(['a'])]);
  expect(targets(['a', 'b'], ['b', 'a'])).toEqual([new Set(['a', 'b', null]), new Set(['a', 'b', null])]);
});

it('advances at the coverage boundary only when full words and repeated positions improve', () => {
  const { predictions, labels } = study();
  const report = score(predictions, labels);
  expect(report.advance).toBe(true);
  expect(report.overall.selected).toMatchObject({ cases: 5, concepts: 5, divergent: 5, newConcepts: 5,
    context: { exact: 5, changes: { supported: 5 }, repeated: { supported: 10 } } });
  labels[0].answer = [...'aba'];
  labels[3].answer = [...'aba'];
  expect(score(predictions, labels).criteria).toMatchObject({ positions: false, precision: true });
  labels[6].answer = [...'aba'];
  expect(score(predictions, labels).criteria).toMatchObject({ words: false, precision: false });
});

it('rejects a second unsupported change within either control panel', () => {
  for (const index of [1, 2]) {
    const { predictions, labels } = study();
    Object.assign(predictions[index], change);
    expect(score(predictions, labels).advance).toBe(true);
    Object.assign(predictions[index + 3], change);
    expect(score(predictions, labels).criteria.controls).toBe(false);
  }
});

it('keeps all abstentions separate from unsupported and ambiguous edits', () => {
  const report = score([{ id: 'x', copy: [...'aa'], alignment: null, context: [...'ea'], evidence: [
    { index: 0, left: [0], right: [] }, { index: 1, left: [], right: [1] },
  ] }], [{ id: 'x', matchedId: 'x', panel: 'related', concept: '1', family: 'A', answer: ['a'] }]);
  expect(report.overall.selected).toMatchObject({ divergent: 0, alignment: { abstained: 1, wrong: 0 },
    context: { positions: { supported: 0, contradicted: 1, ambiguous: 1 } } });
  expect(report.advance).toBe(false);
});

it('rejects partial, repeated and shuffled answer keys and never rewards silence', () => {
  const { predictions, labels } = study();
  expect(() => score(predictions, labels.slice(1))).toThrow(/Incomplete/);
  expect(() => score(predictions, [...labels].reverse())).toThrow(/order/);
  expect(() => score(predictions, labels.map(() => labels[0]))).toThrow(/duplicate/);
  const silent = score(predictions.map(p => ({ id: p.id, ...unchanged })), labels);
  expect(silent.criteria).toEqual({ words: false, coverage: false, precision: false, positions: false, controls: true });
});
