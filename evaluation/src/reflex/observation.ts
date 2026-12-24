import { predict, sha, type Anchor } from './predict.js';

type Form = string[];
type Outcome = Form | null | 'failure';
type Panel = 'related' | 'unrelated';
export type Trial = { id: string; query: Form; anchors: Anchor[] };
export type Scored = ReturnType<typeof observe> & { panel: Panel; answer: Form };
const equal = (a: Outcome, b: Form) => Array.isArray(a) && a.length === b.length && a.every((t, i) => t === b[i]);

/** Both choices are fixed from donor tokens alone. The case ID only seeds the common shuffle. */
export function select(id: string, query: Form, known: Form[], offers: Form[]) {
  if (known.length !== 2 || !offers.length) throw new Error('Expected two known examples and at least one offer');
  const weights = [...new Set(query)].map(t => ({
    token: t, points: 6 / (1 + known.filter(form => form.includes(t)).length),
  }));
  const scores = offers.map(form => weights.reduce((sum, w) => sum + (form.includes(w.token) ? w.points : 0), 0));
  const ranks = offers.map((_, i) => sha('r5-random-v1/' + id + '/' + i));
  let active = 0, random = 0;
  for (let i = 1; i < offers.length; i++) {
    if (ranks[i] < ranks[random]) random = i;
    if (scores[i] > scores[active] || (scores[i] === scores[active] && ranks[i] < ranks[active])) active = i;
  }
  return { active, random, scores };
}

function alignment(query: Form, anchors: Anchor[]): Outcome {
  const d = predict(query, anchors).decisions.alignment;
  return d.status === 'emit' ? d.units : d.status === 'abstain' ? null : 'failure';
}

export function observe({ id, query, anchors }: Trial) {
  const known = anchors.slice(0, 2), candidates = anchors.slice(2);
  const donors = candidates.map(a => a.source);
  const choices = select(id, query, known.map(a => a.source), donors);
  const before = alignment(query, known);
  const after: Outcome[] = new Array(candidates.length);
  // Evaluate the selected arms first, then replay every other choice in isolation for diagnostics.
  for (const i of new Set([choices.active, choices.random, ...candidates.keys()])) {
    after[i] = alignment(query, [...known, candidates[i]]);
  }
  return { id, query, donors, ...choices, before, after };
}

function exact(row: Scored, outcome: Outcome) {
  return row.panel === 'related' && equal(outcome, row.answer);
}

function totals(rows: Scored[], prediction: (row: Scored) => Outcome) {
  const counts = { exact: 0, wrong: 0, abstained: 0, failures: 0, emitted: 0, gains: 0, losses: 0, changed: 0, unsupported: 0 };
  for (const row of rows) {
    const outcome = prediction(row);
    const correct = exact(row, outcome);
    const prior = exact(row, row.before);
    if (correct && !prior) counts.gains++;
    if (!correct && prior) counts.losses++;
    if (outcome === 'failure') counts.failures++;
    else if (outcome === null) counts.abstained++;
    else {
      counts.emitted++;
      if (row.panel === 'unrelated') counts.unsupported++;
      else if (!correct) counts.wrong++;
      else {
        counts.exact++;
        if (!equal(row.query, row.answer)) counts.changed++;
      }
    }
  }
  return counts;
}

export function summarize(rows: Scored[]) {
  const before = totals(rows, r => r.before);
  const active = totals(rows, r => r.after[r.active]);
  const random = totals(rows, r => r.after[r.random]);
  const copy = totals(rows, r => r.query);
  const hits = rows.map(r => r.after.filter(a => exact(r, a)).length);
  const uniformExact = rows.reduce((sum, r, i) => sum + hits[i] / r.after.length, 0);
  const opportunities = rows.filter((r, i) => !exact(r, r.before) && hits[i] > 0).length;
  const attainableChanges = rows.filter((r, i) => hits[i] > 0 && !equal(r.query, r.answer)).length;
  const differentChoices = rows.filter(r => r.active !== r.random).length;
  const unavoidableLosses = rows.filter((r, i) => exact(r, r.before) && !hits[i]).length;
  const noUsefulOption = rows.filter((r, i) => r.panel === 'related' && !exact(r, r.before) && !hits[i]).length;
  const atRisk = rows.filter((r, i) => exact(r, r.before) && hits[i] < r.after.length).length;
  const offers = rows.reduce((sum, r) => sum + r.after.length, 0);
  const failures = before.failures + rows.reduce((sum, r) => sum + r.after.filter(a => a === 'failure').length, 0);
  return { cases: rows.length, before, active, random, copy, uniformExact: Number(uniformExact.toFixed(6)),
    opportunities, attainableChanges, noUsefulOption, atRisk, unavoidableLosses, differentChoices, offers, failures };
}

export function report(rows: Scored[]) {
  const main = rows.filter(r => r.panel === 'related');
  const related = summarize(main);
  const sensitivity = summarize(main.filter(r => !r.donors.some(d => equal(d, r.query))));
  const unrelated = summarize(rows.filter(r => r.panel === 'unrelated'));
  const panels = [related, sensitivity];
  const criteria = {
    improvesExact: panels.every(p => p.active.exact > Math.max(p.before.exact, p.random.exact, p.uniformExact, p.copy.exact)),
    limitsWrong: panels.every(p => p.active.wrong <= Math.min(p.before.wrong, p.random.wrong)),
    limitsUnsupported: unrelated.active.unsupported <= Math.min(unrelated.before.unsupported, unrelated.random.unsupported),
    complete: related.failures + unrelated.failures === 0,
  };
  return { related, sensitivity, unrelated, criteria, advance: Object.values(criteria).every(Boolean) };
}
