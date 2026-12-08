import { afterEach, describe, expect, it, vi } from 'vitest';
import { localChat } from './model.js';
import { verifyRow } from './r1-capture.js';
import { arms, conditions, counts, developmentCases, grade, requestFor, schedule, type Capture } from './r1.js';

const cases = developmentCases();
const solvable = cases.find(e => !e.learner.id.endsWith('-copy') && e.truth.some(t => t.status === 'identified'))!;
const known = solvable.truth.find(t => t.status === 'identified')!;
const outside = solvable.truth.find(t => t.status === 'insufficient')!;
const body = (content: string): Capture => ({ body: { done: true, done_reason: 'stop', message: { content }, prompt_eval_count: 50, eval_count: 12 } });
const lines = (answer: string, other: string) => body(known.id + ': ' + answer + '\n' + outside.id + ': ' + other);

describe('R1 paired development diagnosis', () => {
  it('matches inputs, includes every uncertainty control and reverses condition order on repeat', () => {
    const cells = schedule(cases);
    expect(cells).toHaveLength(384);
    expect(new Set(cells.map(c => JSON.stringify(c))).size).toBe(384);
    expect(new Set(cases.map(c => c.provenance.split))).toEqual(new Set(['development']));
    for (const source of cases) for (const arm of arms) {
      const requests = conditions.map(c => requestFor(source, c));
      expect(new Set(requests.map(r => r.messages[1].content)).size).toBe(1);
      expect(requests[0].messages).toEqual(requests[1].messages);
      expect(requests[3].messages[0].content).toContain('First test membership');
      expect(requests[2].messages[0].content).not.toContain('First test membership');
      expect(JSON.parse(requests[0].messages[1].content)).not.toHaveProperty('truth');
      const order = (pass: number) => cells.filter(c => c.episodeId === source.learner.id && c.arm === arm && c.pass === pass).map(c => c.condition);
      expect(order(2)).toEqual(order(1).reverse());
    }
    expect(cases.filter(c => c.learner.id.endsWith('-copy')).every(c =>
      c.learner.task === 'lexical' && c.learner.observations.some(o =>
        c.learner.challenges.some(q => 'form' in q && q.form === o.form)))).toBe(true);
  });

  it('counts unsupported guesses, exact meaning, missing and invalid responses separately', () => {
    expect(counts(grade(solvable, 'text', lines(known.acceptable[0][0], 'insufficient-evidence'))))
      .toMatchObject({ exact: 1, answered: 1, uncertainCorrect: 1, failures: 0, unsupported: 0, strictCorrect: null });
    expect(counts(grade(solvable, 'text', lines('invented', 'moon')))).toMatchObject({ exact: 0, unsupported: 2 });
    expect(counts(grade(solvable, 'text', body(known.id + ': ambiguity')))).toMatchObject({ identifiableAbstentions: 1, failures: 1 });
    for (const malformed of [known.id + ': moon\n' + known.id + ': water', 'I think the answer might be stone']) {
      expect(counts(grade(solvable, 'text', body(malformed)))).toMatchObject({ failures: 2, identifiableAbstentions: 0 });
    }
    const truncated = { body: { done: true, done_reason: 'length', message: { content: known.id + ': moon' } } };
    expect(counts(grade(solvable, 'text', truncated)).failures).toBe(2);
    const ambiguous = cases.find(e => e.truth.some(t => t.status === 'ambiguous'))!;
    const t = ambiguous.truth.find(t => t.status === 'ambiguous')!;
    const answers = t.acceptable.map(v => v[0]);
    const score = (s: string) => grade(ambiguous, 'text', body(t.id + ': ' + s)).find(i => i.id === t.id)!;
    expect(score(answers[0]).unsupported).toBe(true);
    expect(score(answers.reverse().join(' | ')).correct).toBe(true);
  });

  it('preserves the historical citation score separately from the semantic comparison', () => {
    const predictions = [{ id: known.id, kind: 'answer', value: known.acceptable[0], confidence: 1, evidenceIds: ['nonexistent'] },
      { id: outside.id, kind: 'abstain', reason: 'insufficient-evidence' }];
    const result = grade(solvable, 'json', body(JSON.stringify({ kind: 'final', response: { protocol: solvable.learner.protocol, predictions } })));
    expect(counts(result)).toMatchObject({ exact: 1, unsupported: 0, strictCorrect: 1 });
    expect(result.find(i => i.id === known.id)!.strict?.falseClaim).toBe(true);
  });

  it('rejects a retained cell with a substituted request, model or run position', () => {
    const cell = schedule(cases)[0];
    const request = requestFor(cases[0], cell.condition);
    const row = { cell, request, elapsedMs: 10, capture: { body: { model: 'fixture' } } };
    expect(() => verifyRow(row, cell, request, 'fixture')).not.toThrow();
    expect(() => verifyRow(row, { ...cell, pass: 2 }, request, 'fixture')).toThrow('Schedule');
    expect(() => verifyRow(row, cell, { ...request, format: null }, 'fixture')).toThrow('request');
    expect(() => verifyRow(row, cell, request, 'other')).toThrow('identity');
  });

  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  it('actually omits the wire format for ordinary decoding while preserving the old JSON default', async () => {
    vi.stubEnv('OLLAMA_BASE_URL', 'http://127.0.0.1:11438');
    const sent: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      let value;
      if (url.endsWith('/api/tags')) value = { models: [{ name: 'fixture', digest: 'test', size: 1 }] };
      else if (url.endsWith('/api/show')) value = { capabilities: ['completion'], model_info: { family: 'fixture' } };
      else { sent.push(JSON.parse(String(init.body))); value = { done: true }; }
      return new Response(JSON.stringify(value));
    });
    const config = { name: 'fixture', digest: 'test', seed: 0, numCtx: 8192 };
    const original = requestFor(solvable, 'schema');
    for (const format of [null, undefined, original.format]) {
      await localChat({ ...original, format }, config, AbortSignal.timeout(1000));
    }
    expect(sent[0]).not.toHaveProperty('format');
    expect(sent[1].format).toBe('json');
    expect(sent[2].format).toEqual(original.format);
  });
});
