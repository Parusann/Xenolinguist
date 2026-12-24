import type { ComparisonMatch, EvidencePair } from '../../../shared/schemas/atlas-comparison.js';
import { optimalOutputs } from './optimal-outputs.js';

type Match = Pick<ComparisonMatch, 'rules' | 'conflicts' | 'pairs' | 'correspondenceBasis'>;
type Citation = Pick<EvidencePair, 'referenceId' | 'queryId'>;
type Reason = 'included' | 'gap' | 'tie';
type Observation = {
  pair: EvidencePair;
  reason: Reason;
  source: string[];
  target: string[];
  position: number;
  outputs: (string | null)[];
};
export type Verdict = 'cited' | 'agrees' | 'ambiguous' | 'contradicts' | 'observed' | 'excluded';
export type Example = Observation & { verdict: Verdict };
export type Review = {
  source: string;
  targets: string[];
  rule: Match['rules'][number] | null;
  examples: Example[];
  unresolved: Citation[];
};
const key = ({ referenceId, queryId }: Citation) => JSON.stringify([referenceId, queryId]);

// A single candidate has at most 64 selected pairs, with up to 96 units on
// either side. Never expand alignments beyond the original worker limits.
const MAX_PAIRS = 64, MAX_UNITS = 96;

/** A read-only index over a saved report. No re-ranking, inference or network access. */
export function reviewEvidence(match: Match) {
  const phonetic = match.correspondenceBasis === 'declared-phonetic-segments';
  const byToken = new Map<string, Observation[]>();
  const missing: EvidencePair[] = [];
  let skipped = Math.max(0, match.pairs.length - MAX_PAIRS);
  let cells = 0;
  for (const pair of match.pairs.slice(0, MAX_PAIRS)) {
    const alignment = phonetic ? pair.phonetic : pair.orthographic;
    if (!alignment?.steps?.length) { missing.push(pair); continue; }
    if (alignment.steps.length > 2 * MAX_UNITS) { skipped++; continue; }
    const source: string[] = [], target: string[] = [];
    for (const step of alignment.steps) {
      if (step.source !== null) source.push(step.source);
      if (step.target !== null) target.push(step.target);
    }
    if (source.length > MAX_UNITS || target.length > MAX_UNITS) { skipped++; continue; }
    if (!source.length || !target.length) { missing.push(pair); continue; }

    const reason = !alignment.unique ? 'tie' :
      alignment.steps.length !== source.length || alignment.steps.length !== target.length ? 'gap' : 'included';
    // Only ties need an optimal-path search. The saved step is conclusive for unique paths.
    if (reason === 'tie') cells += (source.length + 1) * (target.length + 1);
    const choices = reason === 'tie' ? optimalOutputs(source, target) :
      alignment.steps.filter(step => step.source !== null).map(step => [step.target]);
    source.forEach((token, position) => {
      const items = byToken.get(token) ?? [];
      items.push({ pair, reason, source, target, position, outputs: choices[position] });
      byToken.set(token, items);
    });
  }

  const rules = match.rules.map((rule): Review => {
    const citations = new Set(rule.evidence.map(key));
    const found = new Set<string>();
    const examples = (byToken.get(rule.source) ?? []).map((item): Example => {
      const id = key(item.pair);
      let verdict: Verdict;
      if (!item.outputs.includes(rule.target)) verdict = 'contradicts';
      else if (item.outputs.length > 1) verdict = 'ambiguous';
      else if (item.reason === 'included' && citations.has(id)) {
        found.add(id);
        verdict = 'cited';
      } else verdict = 'agrees';
      return { ...item, verdict };
    });
    return { rule, source: rule.source, targets: [rule.target], examples,
      unresolved: rule.evidence.filter(entry => !found.has(key(entry))) };
  });
  const conflicts = match.conflicts.map(({ source, targets }): Review => ({
    rule: null, source, targets, unresolved: [],
    examples: (byToken.get(source) ?? []).map((item): Example => ({
      ...item, verdict: item.reason === 'included' ? 'observed' : 'excluded',
    })),
  }));
  return { rules, conflicts, missing, skipped, cells };
}
