import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { available, choose, decode, fit, hash, type Bundle } from './policy.js';
import { passes } from './report.js';
import { stimulus } from './stimuli.js';

const anchors = ['a', 'b', 'c', 'd'].map(t => ({ id:t, source:[t], target:[t] }));
const request = stimulus('neutral', ['a'], anchors);

test('an identical second form cannot win, even with the highest score', () => {
  assert.equal(request.optionB, null);
  assert.deepEqual(available(request), [0, 2]);
  assert.equal(choose({ request, log:[1, 9, 0] }), 0);
  assert.equal(choose({ request, log:[1, 9, 2] }), 2);
  assert.equal(choose({ request, log:[1, 9, 1] }), 0);
  assert.equal(choose({ request, log:null }), null);
});

test('a distinct alignment can win when available', () => {
  const changed = { ...request, optionB:['x'] };
  assert.equal(choose({ request:changed, log:[1, 2, 0] }), 1);
  assert.throws(() => fit([], []), /training mix/);
});

test('replay binds the three action probabilities to their schedule and runtime', () => {
  const locked = JSON.parse(readFileSync(new URL('../../protocols/r3-runtime.json', import.meta.url), 'utf8'));
  const bytes = Buffer.from(JSON.stringify(request));
  const top = ['A','B','C'].map((token, i) => ({ token, id:locked.runtime.actionTokenIds[i], prob:[0.7, 0.2, 0.1][i] }));
  const row = { id:request.id, elapsedMs:1, inputTokens:[100], prompt:request.messages.map(m => m.content).join('\n'),
    response:{ model:'r3-bf16', tokens_predicted:1, truncated:false, completion_probabilities:[{ top_probs:top }] } };
  const bundle: Bundle = { meta:{ ...locked, split:'train', requestSha256:hash(bytes), candidateSha256:null, inputTokenCap:1536 }, rows:[row] };
  const replay = () => decode([request], bytes, bundle);
  assert.equal(choose(replay()[0]), 0);
  assert.throws(() => decode([request], Buffer.from('other'), bundle), /identity/);
  row.inputTokens = Array(1537).fill(1);
  assert.throws(replay, /response/);
  row.inputTokens = [100];
  top[2].prob = 0.3;
  assert.throws(replay, /sum/);
  bundle.rows = [{ id:request.id, elapsedMs:3, failure:'timeout' }];
  assert.equal(choose(replay()[0]), null);
  bundle.meta.settings = {};
  assert.throws(replay, /identity/);
});

test('useful coverage, unsafe emissions and failures independently affect the decision', () => {
  const baseline = { cases:12, emitted:4, exact:2, exactChanged:0, wrong:2, unsupported:0, abstained:8, failures:0, attainable:5 };
  const candidate = { ...baseline, emitted:6, exact:3, exactChanged:1, wrong:3, abstained:6 };
  const negative = { ...baseline, exact:0, emitted:1, unsupported:1, wrong:1 };
  const gate = (main = candidate, controls = negative) => passes(main, baseline, baseline, controls, negative);
  assert.equal(gate().passed, true);
  assert.equal(gate({ ...candidate, exact:2 }).criteria.gainOverBoth, false);
  assert.equal(gate({ ...candidate, exactChanged:0 }).criteria.changed, false);
  assert.equal(gate({ ...candidate, emitted:7 }).criteria.precision, false);
  assert.equal(gate({ ...candidate, wrong:5 }).criteria.wrongRelated, false);
  assert.equal(gate(candidate, { ...negative, unsupported:2 }).criteria.unrelated, false);
  assert.equal(gate(candidate, { ...negative, failures:1 }).criteria.complete, false);
});
