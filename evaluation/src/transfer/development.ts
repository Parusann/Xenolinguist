/** Reconstruct the exploratory Japonic schedule and exercise the fixed R8 policy before validation. */
import { readFile } from 'node:fs/promises';
import { fixture, jsonLines, loadInputs, sha } from '../reflex/predict.js';
import { choose } from './policy.js';
import path from 'node:path';

type Label = { id: string; panel: string; concept: string; sourceSet: string; sourceId: string; targetId: string; answer: string[] };
const equal = (a: string[] | null, b: string[]) => JSON.stringify(a) === JSON.stringify(b);

async function main() {
  const { pairs, queries } = await loadInputs('development');
  const raw = await readFile(path.join(fixture, 'development.gold.jsonl'));
  if (sha(raw) !== '6c58f43ddb78e290e2da225d1eae0cac2e0becfd102b351dddf3e4628b510250') {
    throw new Error('R7 development labels changed');
  }
  const gold = jsonLines<Label>(raw).filter(r => r.panel === 'related');
  const labels = new Map(gold.map(g => [g.id, g]));
  const hidden = new Set(gold.map(g => g.targetId));
  const items = queries.filter(q => q.anchorLimit === 48).map(q => {
    const [, language, target] = q.pairId.split('/');
    const { concept, sourceSet, sourceId } = labels.get(q.id)!;
    if (hidden.has(sourceId)) throw new Error('Exposed target');
    return { ...q, language, target, concept, sourceSet, sourceId };
  });
  const donors = [...new Map(items.map(q => [q.sourceId, q])).values()];
  const runs = items.map(q => {
    const key = (lang: string) => 'japonic/' + lang + '/' + q.target;
    const rank = (s: string) => sha('r7-extra-v1/' + q.id + '/' + s);
    const other = donors.filter(d => d.language !== q.language && d.language !== q.target &&
      d.concept === q.concept && d.sourceSet === q.sourceSet && pairs.has(key(d.language)))
      .sort((a, b) => rank(a.sourceId) < rank(b.sourceId) ? -1 : 1)[0];
    const second = new Map((other ? pairs.get(key(other.language))! : []).map(a => [a.id, a]));
    const anchors = pairs.get(q.pairId)!.filter(a => !other || second.has(a.id)).map(a => {
      const b = second.get(a.id);
      if (b && !equal(a.target, b.target)) throw new Error('Conflicting calibration target');
      return { first: a.source, second: b?.source ?? null, target: a.target };
    });
    const hits = (side: 'first' | 'second') => anchors.filter(a => equal(a[side], a.target)).length;
    const original = other && hits('second') > hits('first') ? other.source : q.source;
    return { id: q.id, original, paired: !!other,
      ...choose({ first: q.source, second: other?.source ?? null, anchors: anchors.slice(0, 8) }) };
  });
  const exact = (method: 'original' | 'first' | 'second' | 'chosen' | 'selective') =>
    runs.filter(r => equal(r[method], labels.get(r.id)!.answer)).length;
  const summary = { cases: runs.length, paired: runs.filter(r => r.paired).length, primary: exact('first'),
    secondary: exact('second'), original: exact('original'), chosen: exact('chosen'),
    emitted: runs.filter(r => r.selective).length, selective: exact('selective') };
  console.log('Japonic development', summary);
  if (summary.cases !== 127 || summary.paired !== 83 || summary.primary !== 25 ||
      summary.secondary !== 24 || summary.original !== 34) throw new Error('Development replay changed');
}

void main();
