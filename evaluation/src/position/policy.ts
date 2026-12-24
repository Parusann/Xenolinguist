import { alignUnits } from '../../../engine/src/comparison/alignment.js';
import { pluralityPositions } from '../reflex/predict.js';

type Query = { source: string[]; anchors: { source: string[]; target: string[] }[] };
export type Input = Query & { id: string };
export type Prediction = ReturnType<typeof propose> & { id: string };
type Example = { source: string[]; spelling: string; index: number; mapped: (string | null)[] };
type Vote = { output: string | null; index: number; spelling: string };
type Evidence = { index: number; left: number[]; right: number[] };

// A repeated spelling can cast at most one vote. Discard it if the same cue
// maps to different outputs, even inside a single calibration word.
function majority(source: string[], index: number, side: -1 | 1, examples: Example[]) {
  const votes = new Map<string, Vote | null>();
  for (const word of examples) {
    for (let i = 0; i < word.source.length; i++) {
      if (word.source[i] !== source[index] || word.source[i + side] !== source[index + side]) continue;
      const output = word.mapped[i];
      const previous = votes.get(word.spelling);
      if (previous === undefined) votes.set(word.spelling, { output, index: word.index, spelling: word.spelling });
      else if (previous?.output !== output) votes.set(word.spelling, null);
    }
  }
  const groups = new Map<string | null, Vote[]>();
  let total = 0;
  for (const vote of votes.values()) {
    if (!vote) continue;
    const group = groups.get(vote.output) ?? [];
    group.push(vote);
    groups.set(vote.output, group);
    total++;
  }
  for (const [output, support] of groups) {
    if (support.length * 2 > total) return { output, support };
  }
}

function contrast(source: string[], indices: number[], examples: Example[]) {
  const proposals = [];
  const supportingWords = new Set<string>();
  for (const index of indices) {
    const left = majority(source, index, -1, examples);
    const right = majority(source, index, 1, examples);
    if (left && right && left.output !== right.output) return;
    const output = (left ?? right)?.output;
    if (output == null) return;
    const ids = (votes: Vote[] = []) => votes.map(v => {
      supportingWords.add(v.spelling);
      return v.index;
    });
    const evidence = { index, left: ids(left?.support), right: ids(right?.support) };
    proposals.push({ output, evidence });
  }
  if (supportingWords.size >= 2 && new Set(proposals.map(p => p.output)).size >= 2) return proposals;
}

/** A decision sees only one source and its ordered calibration pairs. */
export function propose({ source, anchors }: Query) {
  const valid = (units: string[]) => units.length >= 1 && units.length <= 48 &&
    units.every(t => typeof t === 'string' && t.length > 0);
  if (!valid(source) || anchors.length > 48 || anchors.some(a => !valid(a.source) || !valid(a.target))) {
    throw new Error('Invalid R10 query');
  }
  const budget = { usedCells: 0, maxCells: 250000, deadline: performance.now() + 5000 };
  const alignments = anchors.map(a => alignUnits(a.source, a.target, budget));
  const positions = pluralityPositions(source, alignments);
  const alignment = positions?.some(t => t !== null) ? positions : null;
  const examples = alignments.flatMap((a, index) => a.unique ? [{
    index, source: anchors[index].source, spelling: JSON.stringify(anchors[index].source),
    mapped: a.steps.filter(s => s.source !== null).map(s => s.target),
  }] : []);
  const context = [...source];
  const evidence: Evidence[] = [];
  for (const token of new Set(source)) {
    const indices = source.flatMap((t, i) => t === token ? [i] : []);
    if (indices.length < 2) continue;
    for (const p of contrast(source, indices, examples) ?? []) {
      context[p.evidence.index] = p.output;
      evidence.push(p.evidence);
    }
  }
  if (performance.now() >= budget.deadline) throw new Error('R10 case deadline exceeded');
  return { copy: source, alignment, context, evidence: evidence.sort((a, b) => a.index - b.index) };
}
