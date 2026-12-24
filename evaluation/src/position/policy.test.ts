import { expect, it } from 'vitest';
import { propose } from './policy.js';

// Each character represents one synthetic transcription token.
function run(word: string, ...pairs: [string, string][]) {
  return propose({ source: [...word], anchors: pairs.map(([a, b]) => ({ source: [...a], target: [...b] })) });
}

it('distinguishes opposite word edges and records evidence for the unchanged occurrence', () => {
  expect(run('aba', ['ac', 'ec'], ['da', 'da'])).toMatchObject({
    copy: [...'aba'], alignment: [...'aba'], context: [...'eba'],
    evidence: [{ index: 0, left: [0], right: [] }, { index: 2, left: [], right: [1] }],
  });
});

it('tracks donor positions through insertions and preserves both agreeing sides', () => {
  expect(run('paba', ['kpab', 'ktpeb'], ['fa', 'fa'])).toMatchObject({
    context: [...'peba'],
    evidence: [{ index: 1, left: [0], right: [0] }, { index: 3, left: [], right: [1] }],
  });
});

it('orders evidence by position across multiple repeated tokens', () => {
  expect(run('abzab', ['ac', 'ec'], ['cza', 'cza'], ['qbz', 'qiz'], ['db', 'db'])).toMatchObject({
    context: [...'eizab'],
    evidence: [{ index: 0, left: [0], right: [] }, { index: 1, left: [], right: [2] },
      { index: 3, left: [1], right: [] }, { index: 4, left: [], right: [3] }],
  });
});

it('vetoes an entire contrast when one side disagrees or votes for deletion', () => {
  for (const target of ['ic', 'c']) {
    expect(run('aba', ['ac', target], ['dab', 'deb'], ['fa', 'fa']))
      .toMatchObject({ context: [...'aba'], evidence: [] });
  }
});

it('requires a strict majority for a cue even when one output has a plurality', () => {
  expect(run('aba', ['ac', 'ec'], ['ad', 'ed'], ['af', 'if'], ['ag', 'og'], ['fa', 'fa']))
    .toMatchObject({ context: [...'aba'], evidence: [] });
});

it('counts a donor spelling once and discards its conflicting observations', () => {
  expect(run('aba', ['ac', 'ec'], ['ac', 'ec'], ['ad', 'id'], ['fa', 'fa']))
    .toMatchObject({ context: [...'aba'], evidence: [] });
  expect(run('aba', ['ac', 'ec'], ['ac', 'ic'], ['ad', 'ed'], ['ad', 'ed'], ['fa', 'fa'], ['ag', 'eg']))
    .toMatchObject({ context: [...'eba'],
      evidence: [{ index: 0, left: [2, 5], right: [] }, { index: 2, left: [], right: [4] }] });
});

it('requires distinct supporting words and excludes anchors with ambiguous alignments', () => {
  expect(run('aba', ['aca', 'eca'], ['aca', 'eca'])).toMatchObject({ context: [...'aba'], evidence: [] });
  // The two adjacent c tokens give two equally cheap deletions.
  expect(run('aba', ['adcct', 'edct'], ['fa', 'fa'])).toMatchObject({ context: [...'aba'], evidence: [] });
});

it('requires support at every occurrence and a real difference between outputs', () => {
  expect(run('abaca', ['af', 'ef'], ['da', 'da'])).toMatchObject({ context: [...'abaca'], evidence: [] });
  expect(run('aba', ['ac', 'ec'], ['da', 'de']))
    .toMatchObject({ alignment: [...'ebe'], context: [...'aba'], evidence: [] });
});

it('preserves R2 deletion positions and abstains on empty forms and unresolved ties', () => {
  expect(run('aba', ['ac', 'c']).alignment).toEqual([null, 'b', null]);
  expect(run('aba', ['ac', 'c'], ['db', 'd']).alignment).toBeNull();
  expect(run('aba', ['ac', 'ec'], ['ad', 'id']).alignment).toBeNull();
});
