import { predict } from '../reflex/predict.js';
import { distance } from '../reflex/score.js';

type Form = string[];
type Example = { first: Form; second: Form | null; target: Form };
export type Query = Omit<Example, 'target'> & { anchors: Example[] };
export type Input = Query & { id: string };
export type Prediction = ReturnType<typeof choose> & { id: string };
const equal = (a: Form, b: Form) => a.length === b.length && a.every((s, i) => s === b[i]);

function align(source: Form, anchors: Example[], side: 'first' | 'second') {
  const pairs = anchors.map((a, i) => ({ id: 'a' + i, source: a[side]!, target: a.target }));
  const decision = predict(source, pairs).decisions.alignment;
  if (decision.status === 'failure') throw new Error('R8 alignment budget exhausted');
  return decision.status === 'emit' ? decision.units : null;
}

/** One masked example at a time. No language, concept, record ID or other case enters the choice. */
export function choose({ first, second, anchors }: Query) {
  if (anchors.length !== 8 || anchors.some(a => (a.second === null) !== (second === null))) {
    throw new Error('Expected eight calibration rows with matching donor roles');
  }
  const alignment = align(first, anchors, 'first');
  const alternateAlignment = second ? align(second, anchors, 'second') : alignment;
  const firstHits = anchors.filter(a => equal(a.first, a.target)).length;
  const secondHits = anchors.filter(a => a.second && equal(a.second, a.target)).length;
  const useSecond = secondHits > firstHits;
  const chosen = useSecond ? second! : first;
  const best = Math.max(firstHits, secondHits);
  const supported = second && ((equal(first, second) && best >= 2) || (best >= 6 && distance(first, second) <= 1));
  return { firstHits, secondHits, useSecond, first, second: second ?? first, alignment,
    alternateAlignment, chosen, selective: supported ? chosen : null };
}
