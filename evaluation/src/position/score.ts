import { distance } from '../reflex/score.js';
import type { Prediction } from './policy.js';

export type Label = { id: string; family: string; concept: string; matchedId: string;
  panel: 'related' | 'rotated' | 'cross'; answer: string[] | null };
type Row = { p: Prediction; g: Label };
type Target = string | null;
type Method = 'copy' | 'alignment' | 'context';
const form = (positions: Target[] | null) => positions?.filter((t): t is string => t !== null) ?? null;
const exact = (a: string[] | null, b: string[]) => a !== null && a.length === b.length && a.every((t, i) => t === b[i]);

/** Follow every minimal path without enumerating ties. Insertions consume no donor position. */
export function targets(a: string[], b: string[]) {
  const cost = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => i + j));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      cost[i][j] = Math.min(cost[i - 1][j] + 1, cost[i][j - 1] + 1,
        cost[i - 1][j - 1] + Number(a[i - 1] !== b[j - 1]));
    }
  }
  const result = a.map(() => new Set<Target>());
  const reachable = cost.map(row => row.map(() => false));
  reachable[a.length][b.length] = true;
  for (let i = a.length; i >= 0; i--) {
    for (let j = b.length; j >= 0; j--) {
      if (!reachable[i][j]) continue;
      const here = cost[i][j];
      if (i && j && cost[i - 1][j - 1] + Number(a[i - 1] !== b[j - 1]) === here) {
        reachable[i - 1][j - 1] = true;
        result[i - 1].add(b[j - 1]);
      }
      if (i && cost[i - 1][j] + 1 === here) {
        reachable[i - 1][j] = true;
        result[i - 1].add(null);
      }
      if (j && cost[i][j - 1] + 1 === here) reachable[i][j - 1] = true;
    }
  }
  return result;
}

function reference({ p, g }: Row) {
  if (!g.answer?.length) throw new Error('Missing related answer');
  const options = targets(p.copy, g.answer);
  const repeated = p.copy.map((t, i) => p.copy.some((u, j) => i !== j && t === u));
  const divergent = p.copy.some((t, i) => p.copy.some((u, j) =>
    j > i && t === u && [...options[i]].every(x => !options[j].has(x))));
  return { p, concept: g.concept, answer: g.answer, options, repeated, divergent };
}
type Case = ReturnType<typeof reference>;
const counts = () => ({ supported: 0, ambiguous: 0, contradicted: 0 });

function measure(rows: Case[], method: Method) {
  const m = { exact: 0, wrong: 0, abstained: 0, edits: 0, positions: counts(), changes: counts(), repeated: counts() };
  for (const { p, answer, options, repeated } of rows) {
    const proposal = p[method];
    if (!proposal) { m.abstained++; continue; }
    if (proposal.length !== p.copy.length) throw new Error('Missing position');
    const edits = distance(form(proposal)!, answer);
    m.edits += edits;
    if (edits) m.wrong++;
    else m.exact++;
    proposal.forEach((target, i) => {
      const category = !options[i].has(target) ? 'contradicted' : options[i].size === 1 ? 'supported' : 'ambiguous';
      m.positions[category]++;
      if (target !== p.copy[i]) m.changes[category]++;
      if (repeated[i]) m.repeated[category]++;
    });
  }
  return m;
}

function panel(rows: Case[]) {
  const novel = rows.filter(({ p, answer }) => exact(p.context, answer) && !exact(p.copy, answer) &&
    !exact(form(p.alignment), answer));
  const concepts = (cases: Case[]) => new Set(cases.map(r => r.concept)).size;
  return { cases: rows.length, concepts: concepts(rows), divergent: rows.filter(r => r.divergent).length,
    newConcepts: concepts(novel), copy: measure(rows, 'copy'), alignment: measure(rows, 'alignment'),
    context: measure(rows, 'context') };
}

function controls(rows: Row[]) {
  const changed = (method: Method) => rows.filter(({ p }) => p[method] && !exact(form(p[method]), p.copy)).length;
  return { cases: rows.length, copy: changed('copy'), alignment: changed('alignment'), context: changed('context') };
}

function group(rows: Row[]) {
  const main = rows.filter(row => row.g.panel === 'related').map(reference);
  return { related: panel(main), selected: panel(main.filter(row => row.p.evidence.length > 0)),
    rotated: controls(rows.filter(r => r.g.panel === 'rotated')), cross: controls(rows.filter(r => r.g.panel === 'cross')) };
}

type Group = ReturnType<typeof group>;
export function criteria({ related, selected, rotated, cross }: Group, families: Group[]) {
  const c = selected.context.changes;
  const total = c.supported + c.ambiguous + c.contradicted;
  return {
    words: [related, selected].every(p => p.context.exact > Math.max(p.copy.exact, p.alignment.exact)) &&
      related.newConcepts >= 2 && families.every(f => f.related.context.exact >= f.related.copy.exact),
    coverage: selected.cases * 10 >= related.cases && selected.concepts >= 5 && families.every(f => f.selected.cases > 0),
    precision: selected.cases > 0 && selected.context.exact * 2 >= selected.cases,
    positions: total > 0 && c.supported * 3 >= total * 2 && c.contradicted * 5 <= total &&
      selected.context.repeated.contradicted < selected.copy.repeated.contradicted,
    controls: [rotated, cross].every(p => p.cases > 0 && p.context <= 1),
  };
}

export function score(predictions: Prediction[], labels: Label[]) {
  if (!labels.length || labels.length !== predictions.length || new Set(labels.map(g => g.id)).size !== labels.length) {
    throw new Error('Incomplete or duplicate R10 schedule');
  }
  const rows = predictions.map((p, i) => {
    const g = labels[i];
    if (g.id !== p.id) throw new Error('R10 key order differs');
    return { p, g };
  });
  const overall = group(rows);
  const names = [...new Set(labels.map(g => g.family))].sort();
  const families = Object.fromEntries(names.map(name => [name, group(rows.filter(r => r.g.family === name))]));
  const tests = criteria(overall, Object.values(families));
  return { overall, families, criteria: tests, advance: Object.values(tests).every(Boolean) };
}
