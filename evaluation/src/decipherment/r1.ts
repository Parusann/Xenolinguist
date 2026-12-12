import { z } from 'zod';
import { createCorpus } from './corpus.js';
import { learnerView, privateEpisodeSchema, responseSchema, valueKey, setKey, type PrivateEpisode } from './contracts.js';
import { inferTruth } from './reference.js';
import { actionFormat, structuredPrompt, type ChatRequest } from './model.js';
import { scoreEpisode, type Outcome } from './score.js';

export const conditions = ['schema', 'json', 'text', 'procedure'] as const;
export type Condition = typeof conditions[number];
export const arms = ['base', 'candidate'] as const;
export type Arm = typeof arms[number];
export type Cell = { arm: Arm; pass: number; condition: Condition; episodeId: string };

export function developmentCases() {
  const original = createCorpus('development').filter(e => e.learner.task === 'lexical');
  const copies: PrivateEpisode[] = [];
  for (const source of original) {
    const e = learnerView(source);
    if (e.task !== 'lexical' || e.observations.length !== 3) continue;
    const learner = { ...e, id: e.id + '-copy', challenges: e.challenges.map(c =>
      e.formCandidates.includes(c.form) ? { ...c, form: e.observations[0].form } : c) };
    copies.push(privateEpisodeSchema.parse({ learner, truth: inferTruth(learner), provenance: source.provenance }));
  }
  if (original.length !== 16 || copies.length !== 8) throw new Error('Unexpected development schedule');
  return [...original, ...copies];
}

export function schedule(cases: PrivateEpisode[]): Cell[] {
  const cells: Cell[] = [];
  for (const arm of arms) for (const pass of [1, 2]) {
    cases.forEach((e, index) => {
      const rotated = conditions.map((_, offset) => conditions[(index + offset) % conditions.length]);
      for (const condition of pass === 1 ? rotated : rotated.reverse()) {
        cells.push({ arm, pass, condition, episodeId: e.learner.id });
      }
    });
  }
  return cells;
}

const decisionProcedure = 'Check each challenge separately. First test membership in the form inventory. An outside form has insufficient evidence. For an observed form use its anchored meaning. Otherwise remove every anchored form and meaning. If exactly one meaning remains, answer with it. If several remain, give the full set or say ambiguity.';
export function requestFor(source: PrivateEpisode, condition: Condition): ChatRequest {
  const e = learnerView(source);
  const messages = structuredPrompt(e, false);
  if (condition === 'text' || condition === 'procedure') {
    const marker = '\nFinal action:';
    const boundary = messages[0].content.indexOf(marker);
    if (boundary < 0) throw new Error('Original policy boundary changed');
    const policy = messages[0].content.slice(0, boundary).replace(
      'value is an array containing one meaning ID for the challenge form.\n', '');
    messages[0].content = [policy,
      ...(condition === 'procedure' ? [decisionProcedure] : []),
      'Respond in plain text with exactly one line per challenge and no explanation. Start each line with the challenge ID and a colon, then the one meaning ID, or all possible meaning IDs separated by |, or the word ambiguity, insufficient-evidence or budget. Do not use JSON or Markdown. No tools are available.',
    ].join('\n');
  }
  return { messages, options: { temperature: 0, seed: 0, num_ctx: 8192, num_predict: e.budgets.maxOutputTokens },
    format: condition === 'schema' ? actionFormat(e, false) : null };
}

type Decision = { kind: 'answer' | 'alternatives'; values: string[][] } |
  { kind: 'abstain'; reason: string } | { kind: 'missing' | 'invalid' | 'timeout' | 'error' };
export type Capture = { body: Record<string, any> } | { failure: 'timeout' | 'error'; message: string };

function parseText(content: string, ids: string[]) {
  const parsed = new Map<string, Decision>();
  for (const line of content.trim().split(/\r?\n/).filter(s => s.trim())) {
    const match = /^\s*([A-Za-z0-9_-]+)\s*:\s*(.*?)\s*$/.exec(line);
    if (!match || !ids.includes(match[1]) || parsed.has(match[1])) return null;
    const [, id, text] = match;
    if (['ambiguity', 'insufficient-evidence', 'budget'].includes(text)) {
      parsed.set(id, { kind: 'abstain', reason: text });
    } else {
      const words = text.split('|').map(s => s.trim());
      if (words.length > 16 || new Set(words).size !== words.length || words.some(w => !/^[A-Za-z0-9_-]+$/.test(w))) {
        parsed.set(id, { kind: 'invalid' });
      } else parsed.set(id, { kind: words.length === 1 ? 'answer' : 'alternatives', values: words.map(w => [w]) });
    }
  }
  return parsed;
}

const envelope = z.strictObject({ kind: z.literal('final'), response: responseSchema });
function parseJson(content: string, ids: string[]) {
  let raw: unknown;
  try { raw = JSON.parse(content); } catch { return null; }
  const result = envelope.safeParse(raw);
  if (!result.success) return null;
  const response = result.data.response;
  const parsed = new Map<string, Decision>();
  for (const prediction of response.predictions) {
    if (!ids.includes(prediction.id) || parsed.has(prediction.id)) return null;
    parsed.set(prediction.id, prediction.kind === 'abstain' ? { kind: 'abstain', reason: prediction.reason } :
      { kind: prediction.kind, values: prediction.kind === 'answer' ? [prediction.value] : prediction.values });
  }
  return { parsed, response };
}

export function grade(source: PrivateEpisode, condition: Condition, capture: Capture) {
  const ids = source.learner.challenges.map(c => c.id);
  let parsed: Map<string, Decision> | null = null;
  let fallback: Decision = { kind: 'invalid' };
  let strict: Outcome = { status: 'complete', response: null };
  if ('failure' in capture) {
    fallback = { kind: capture.failure };
    strict = { status: capture.failure, message: capture.message };
  } else {
    const b = capture.body;
    if (b.done === true && b.done_reason === 'stop' && typeof b.message?.content === 'string' &&
        Number.isInteger(b.eval_count) && b.eval_count >= 0 && b.eval_count <= source.learner.budgets.maxOutputTokens &&
        Number.isInteger(b.prompt_eval_count) && b.prompt_eval_count >= 0) {
      if (condition === 'schema' || condition === 'json') {
        const result = parseJson(b.message.content, ids);
        if (result) { parsed = result.parsed; strict = { status: 'complete', response: result.response }; }
      } else parsed = parseText(b.message.content, ids);
    }
  }
  const strictScores = condition === 'schema' || condition === 'json' ? scoreEpisode(source, strict) : undefined;
  return source.truth.map(t => {
    const decision: Decision = parsed ? parsed.get(t.id) ?? { kind: 'missing' } : fallback;
    let correct = false, unsupported = false;
    if (decision.kind === 'answer') {
      correct = t.status === 'identified' && valueKey(decision.values[0]) === valueKey(t.acceptable[0]);
      unsupported = !correct;
    } else if (decision.kind === 'alternatives') {
      correct = t.status === 'ambiguous' && setKey(decision.values) === setKey(t.acceptable);
      unsupported = decision.values.some(v => !t.acceptable.some(w => valueKey(v) === valueKey(w)));
    } else if (decision.kind === 'abstain') {
      correct = (t.status === 'ambiguous' && decision.reason === 'ambiguity') ||
        (t.status === 'insufficient' && decision.reason === 'insufficient-evidence');
    }
    return { id: t.id, truth: t, decision, correct, unsupported,
      failure: ['invalid', 'missing', 'timeout', 'error'].includes(decision.kind),
      strict: strictScores?.find(s => s.id === t.id) };
  });
}

export function counts(items: ReturnType<typeof grade>) {
  const identified = items.filter(i => i.truth.status === 'identified');
  const uncertain = items.filter(i => i.truth.status !== 'identified');
  return {
    total: items.length, identified: identified.length, answered: identified.filter(i => i.decision.kind === 'answer').length,
    exact: identified.filter(i => i.correct).length, identifiableAbstentions: identified.filter(i => i.decision.kind === 'abstain').length,
    uncertain: uncertain.length, uncertainCorrect: uncertain.filter(i => i.correct).length,
    unsupported: items.filter(i => i.unsupported).length, failures: items.filter(i => i.failure).length,
    strictCorrect: items.every(i => i.strict !== undefined) ? items.filter(i => i.strict?.success).length : null,
  };
}
