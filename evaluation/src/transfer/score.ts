import type { Prediction } from './policy.js';

const methods = ['first', 'second', 'alignment', 'alternateAlignment', 'chosen', 'selective'] as const;
type Method = typeof methods[number];
export type Label = { id: string; family: 'Turkic' | 'Tungusic'; concept: string; panel: 'related' | 'mismatch' | 'cross';
  answer: string[]; primaryId: string; secondaryId: string | null; targetId: string; matchedId: string };
type Case = { p: Prediction; g: Label };
const equal = (a: string[] | null, b: string[]) => JSON.stringify(a) === JSON.stringify(b);
const hit = ({ p, g }: Case, method: Method) => g.panel === 'related' && equal(p[method], g.answer);

function count(rows: Case[], method: Method) {
  const result = { emitted: 0, exact: 0, wrong: 0, abstained: 0, unsupported: 0, gains: 0, losses: 0 };
  for (const row of rows) {
    const correct = hit(row, method), baseline = hit(row, 'first');
    if (correct && !baseline) result.gains++;
    if (!correct && baseline) result.losses++;
    if (row.p[method] === null) result.abstained++;
    else {
      result.emitted++;
      if (row.g.panel !== 'related') result.unsupported++;
      else if (correct) result.exact++;
      else result.wrong++;
    }
  }
  return result;
}

export function panel(rows: Case[]) {
  const helped = rows.filter(r => hit(r, 'chosen') && !hit(r, 'first'));
  const scores = Object.fromEntries(methods.map(m => [m, count(rows, m)])) as Record<Method, ReturnType<typeof count>>;
  return { cases: rows.length, selectedSecond: rows.filter(r => r.p.useSecond).length,
    switched: rows.filter(r => !equal(r.p.chosen, r.p.first)).length,
    gainConcepts: new Set(helped.map(r => r.g.concept)).size, ...scores };
}

function group(rows: Case[]) {
  const related = rows.filter(r => r.g.panel === 'related');
  return { related: panel(related), eligible: panel(related.filter(r => r.g.secondaryId !== null)),
    cross: panel(rows.filter(r => r.g.panel === 'cross')), mismatch: panel(rows.filter(r => r.g.panel === 'mismatch')) };
}

export function criteria(overall: ReturnType<typeof group>, families: Record<string, ReturnType<typeof group>>) {
  const { related, eligible, mismatch, cross } = overall;
  const s = related.selective;
  return {
    forced: [related, eligible].every(p => p.chosen.exact > Math.max(p.first.exact, p.second.exact,
      p.alignment.exact, p.alternateAlignment.exact)) && related.gainConcepts >= 2 &&
      Object.values(families).every(f => f.related.chosen.exact >= f.related.first.exact),
    coverage: s.emitted * 10 >= related.cases,
    precision: s.emitted > 0 && s.exact * 5 >= s.emitted * 3,
    negative: mismatch.selective.unsupported <= 1 && cross.selective.unsupported <= 1,
  };
}

export function score(predictions: Prediction[], labels: Label[]) {
  if (predictions.length !== labels.length || new Set(labels.map(g => g.id)).size !== labels.length) {
    throw new Error('Incomplete or duplicate R8 schedule');
  }
  const rows = predictions.map((p, i) => {
    const g = labels[i];
    if (p.id !== g.id) throw new Error('R8 key order differs');
    return { p, g };
  });
  const overall = group(rows);
  const families = { Turkic: group(rows.filter(r => r.g.family === 'Turkic')),
    Tungusic: group(rows.filter(r => r.g.family === 'Tungusic')) };
  for (const f of Object.values(families)) {
    if (f.related.cases < 20 || f.eligible.cases < 10 || f.cross.cases < 10 || f.mismatch.cases < 10) {
      throw new Error('R8 schedule below family minimum');
    }
  }
  const main = rows.filter(r => r.g.panel === 'related');
  function breakdown(key: (r: Case) => string) {
    return Object.fromEntries([...new Set(main.map(key))].sort().map(k => [k, panel(main.filter(r => key(r) === k))]));
  }
  const concepts = breakdown(r => r.g.concept);
  const donors = breakdown(r => r.p.useSecond ? r.g.secondaryId! : r.g.primaryId);
  const tests = criteria(overall, families);
  return { overall, families, concepts, donors, criteria: tests, advance: Object.values(tests).every(Boolean) };
}
