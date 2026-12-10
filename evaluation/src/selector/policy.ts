import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import type { Action, Request } from './stimuli.js';

export type CaptureRow = { id: string; inputTokens?: number[]; prompt?: string; elapsedMs: number;
  failure?: string; response?: { model: string; tokens_predicted: number; truncated: boolean;
    completion_probabilities: { top_probs: { id: number; token: string; prob: number }[] }[] } };
export type Bundle = { meta: { split: string; requestSha256: string; runtime: { build: string; templateSha256: string; modelSha256: string; exeSha256: string; actionTokenIds: number[] };
  candidateSha256: string | null; inputTokenCap: number; settings: unknown }; rows: CaptureRow[] };
type Sample = { request: Request; log: number[] | null };
export type SampleSet = Sample[];
export const hash = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
export const available = (r: Request) => r.optionB ? [0,1,2] : [0,2];
const round = (x: number) => Number(x.toFixed(10));
const zero = () => Array.from({ length: 3 }, () => Array<number>(8).fill(0));

export function decode(requests: Request[], bytes: Buffer, bundle: Bundle): SampleSet {
  const locked = JSON.parse(readFileSync(new URL('../../protocols/r3-runtime.json', import.meta.url), 'utf8'));
  if (hash(bytes) !== bundle.meta.requestSha256 || requests.length !== bundle.rows.length ||
      bundle.meta.inputTokenCap !== 1536 || !isDeepStrictEqual(bundle.meta.runtime, locked.runtime) ||
      !isDeepStrictEqual(bundle.meta.settings, locked.settings)) throw new Error('Capture identity or schedule mismatch');
  return requests.map((request, i) => {
    const row = bundle.rows[i];
    if (row.id !== request.id || !Number.isFinite(row.elapsedMs) || row.elapsedMs < 0) throw new Error('Wrong capture row');
    if (row.failure) return { request, log: null };
    if (!row.prompt || !request.messages.every(m => row.prompt!.includes(m.content)) ||
        !row.inputTokens?.length || row.inputTokens.length > 1536 || !row.inputTokens.every(t => Number.isInteger(t) && t >= 0) ||
        row.response?.tokens_predicted !== 1 || row.response.truncated !== false || row.response.model !== 'r3-bf16') throw new Error('Invalid model response');
    const top = row.response.completion_probabilities;
    if (top.length !== 1 || top[0].top_probs.length !== 3) throw new Error('Expected probabilities for exactly three actions');
    const prob = ['A','B','C'].map((letter, j) => {
      const item = top[0].top_probs.find(p => p.id === bundle.meta.runtime.actionTokenIds[j] && p.token === letter);
      if (!item || !Number.isFinite(item.prob) || item.prob <= 0 || item.prob > 1) throw new Error('Invalid action probability');
      return item.prob;
    });
    if (Math.abs(prob.reduce((a,b) => a+b, 0) - 1) > 1e-4) throw new Error('Action probabilities do not sum to one');
    return { request, log: prob.map(p => Math.log(p) / 4) };
  });
}

function scores(sample: Sample, weights: number[][]) {
  if (!sample.log) throw new Error('Missing model scores');
  return sample.log.map((value, i) => value + weights[i].reduce((s, w, j) => s + w * sample.request.features[j], 0));
}
export function fit(samples: SampleSet, labels: Action[]) {
  if (labels.length !== 48 || samples.length !== 48 || [0,1,2].some(a => labels.filter(l => l === a).length !== 16))
    throw new Error('Incomplete frozen training mix');
  const weights = zero();
  for (let it = 0; it < 600; it++) {
    const grad = zero();
    for (const [i, sample] of samples.entries()) {
      const logits = scores(sample, weights), actions = available(sample.request);
      if (!actions.includes(labels[i])) throw new Error('Training label is unavailable');
      const max = Math.max(...actions.map(a => logits[a]));
      const sum = actions.reduce((s,a) => s + Math.exp(logits[a] - max), 0);
      for (const a of actions) {
        const error = Math.exp(logits[a] - max) / sum - Number(labels[i] === a);
        sample.request.features.forEach((f, j) => { grad[a][j] += error * f / samples.length; });
      }
    }
    weights.forEach((row, a) => row.forEach((w, j) => {
      weights[a][j] -= 0.4 * (grad[a][j] + (j ? 0.02 * w : 0));
    }));
  }
  return weights.map(row => row.map(round));
}

export function choose(sample: Sample, weights = zero()): Action | null {
  if (!sample.log) return null;
  const values = scores(sample, weights);
  const actions = available(sample.request);
  return actions.reduce((best, a) => values[a] > values[best] ? a : best) as Action;
}
