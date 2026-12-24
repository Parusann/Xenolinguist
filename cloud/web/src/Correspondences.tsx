import { useMemo, useRef, useState } from 'react';
import type { ComparisonMatch, EvidencePair } from '../../../shared/schemas/atlas-comparison.js';
import { reviewEvidence, type Example, type Review, type Verdict } from '../../../engine/src/comparison/review.js';
import './correspondences.css';

const PAGE = 5;
const labels: Record<Verdict, string> = {
  cited: 'Cited', agrees: 'Agrees', ambiguous: 'Ambiguous', contradicts: 'Contradicts',
  observed: 'Included', excluded: 'Excluded',
};
const reasons = { included: 'Unique alignment', tie: 'Excluded · tied alignment', gap: 'Excluded · gap' };
const count = (n: number, noun: string) => n + ' ' + noun + (n === 1 ? '' : 's');
const outputs = (values: (string | null)[]) => values.map(v => v === null ? 'deletion' : v).join(' or ');

function Records({ pair }: { pair: EvidencePair }) {
  return <details className="position-ids"><summary>Record IDs</summary>
    <div>Reference <code>{pair.referenceId}</code></div>
    <div>Your record <code>{pair.queryId}</code></div>
    <div>Concept <code>{pair.concept}</code></div>
  </details>;
}

function Observation({ example, phonetic }: { example: Example; phonetic: boolean }) {
  const { source, target, pair, reason, verdict, position, outputs: possible } = example;
  const separator = phonetic ? ' ' : '';
  const word = (units: string[], highlight: boolean) => highlight ?
    <bdi>{units.slice(0, position).join(separator)}{position > 0 && separator}<mark>{units[position]}</mark>
      {position + 1 < units.length && separator}{units.slice(position + 1).join(separator)}</bdi> :
    <bdi>{units.join(separator)}</bdi>;

  return <li className="position-example" data-verdict={verdict}>
    <div className="position-line"><strong>{pair.meaning}</strong><span className="position-verdict">{labels[verdict]}</span></div>
    <div className="position-forms">
      <div><span>Reference</span><div className="word">{word(source, true)}</div>
        {phonetic && <small><bdi>{pair.referenceForm}</bdi></small>}</div>
      <div><span>Your form</span><div className="word">{word(target, reason === 'included')}</div>
        {phonetic && <small><bdi>{pair.queryForm}</bdi></small>}</div>
    </div>
    <div className="position-line"><span>Position {position + 1} · <bdi>{source[position]}</bdi> → <bdi>{outputs(possible)}</bdi></span>
      <span className="position-reason">{reasons[reason]}</span></div>
    <Records pair={pair} />
  </li>;
}

function Examples({ review, phonetic }: { review: Review; phonetic: boolean }) {
  const { rule, examples, unresolved } = review;
  const [filter, setFilter] = useState<Verdict | 'all'>('all');
  const [page, setPage] = useState(0);
  const pageStart = useRef<HTMLParagraphElement>(null);
  const goTo = (next: number) => {
    setPage(next);
    pageStart.current?.focus();
  };
  const order: Verdict[] = rule ? ['contradicts', 'ambiguous', 'cited', 'agrees'] : ['observed', 'excluded'];
  const grouped = order.map(verdict => ({ verdict, items: examples.filter(e => e.verdict === verdict) }));
  const visible = grouped.filter(g => filter === 'all' || filter === g.verdict).flatMap(g => g.items);
  const start = page * PAGE, end = Math.min(start + PAGE, visible.length);
  const options = [{ verdict: 'all' as const, name: 'All', size: examples.length },
    ...grouped.filter(g => g.items.length).map(g => ({ verdict: g.verdict, name: labels[g.verdict], size: g.items.length }))];

  return <div className="position-review">
    <div className="position-line">
      <h4><bdi>{review.source}</bdi> → <bdi>{outputs(review.targets)}</bdi></h4>
      <span>{rule ? count(rule.concepts.length, 'cited concept') : 'Conflicting outputs'}</span>
    </div>
    <p className="form-help">{rule ?
      'Cited words have one best alignment and no gaps. For each other position, Atlas checks how many best alignments support this rule. All means agreement, some means ambiguity, and none means a contradiction.' :
      'Included words give different outputs for this symbol. Atlas did not assign it a rule.'}</p>
    {!!unresolved.length && <div className="position-warning">
      {count(unresolved.length, 'citation')} could not be matched to a supporting pair.
      {unresolved.slice(0, PAGE).map((e, i) => <div key={i}>{e.referenceId} → {e.queryId}</div>)}
      {unresolved.length > PAGE && <div>{unresolved.length - PAGE} more in the exported report.</div>}
    </div>}
    <div className="position-filters" role="group" aria-label="Filter reference positions">
      {options.map(o => <button type="button" key={o.verdict} aria-pressed={filter === o.verdict}
        onClick={() => { setFilter(o.verdict); setPage(0); }}>{o.name} <span>{o.size}</span></button>)}
    </div>
    <p ref={pageStart} tabIndex={-1} className="position-count" role="status">{visible.length ?
      'Showing ' + (start + 1) + '–' + end + ' of ' + count(visible.length, 'position') : 'No matching positions in this report.'}</p>
    <ul className="position-list">{visible.slice(start, end).map(e =>
      <Observation key={JSON.stringify([e.pair.concept, e.position])} example={e} phonetic={phonetic} />)}</ul>
    {visible.length > PAGE && <div className="position-pages">
      <button type="button" disabled={!page} onClick={() => goTo(page - 1)}>Previous</button>
      <span>Page {page + 1} of {Math.ceil(visible.length / PAGE)}</span>
      <button type="button" disabled={end === visible.length} onClick={() => goTo(page + 1)}>Next</button>
    </div>}
  </div>;
}

function Inspector({ match }: { match: ComparisonMatch }) {
  const { rules, conflicts, missing, skipped } = useMemo(() => reviewEvidence(match), [match]);
  const [selected, setSelected] = useState(0);
  const phonetic = match.correspondenceBasis === 'declared-phonetic-segments';
  const current = [...rules, ...conflicts][selected];
  const option = (review: Review, index: number) => {
    const warning = review.rule && review.examples.some(e => e.verdict === 'contradicts' || e.verdict === 'ambiguous');
    return <option key={index} value={index}>{review.source} → {outputs(review.targets)}{warning ? ' · Review exceptions' : ''}</option>;
  };
  return <div className="correspondence-inspector">
    {!rules.length && <p>No symbol rule has enough unambiguous, distinct-word support.</p>}
    {!!skipped && <p className="position-warning">Review limit reached. {count(skipped, 'word pair')} omitted.</p>}
    {!!missing.length && <details className="position-missing">
      <summary>{phonetic ? 'Missing paired transcription' : 'Missing alignment'} · {count(missing.length, 'pair')}</summary>
      <p className="form-help">These pairs cannot be checked on the selected basis.</p>
      {missing.slice(0, PAGE).map(pair => <div key={pair.concept}>{pair.meaning} · {pair.referenceId} → {pair.queryId}</div>)}
      {missing.length > PAGE && <p>{missing.length - PAGE} more in the exported report.</p>}
    </details>}
    {current && <>
      <label>Inspect {phonetic ? 'phonetic segments' : 'spelling symbols'}
        <select value={selected} onChange={event => setSelected(Number(event.target.value))}>
          {!!rules.length && <optgroup label="Supported rules">{rules.map(option)}</optgroup>}
          {!!conflicts.length && <optgroup label="Conflicting symbols">{conflicts.map((r, i) => option(r, rules.length + i))}</optgroup>}
        </select>
      </label>
      <Examples key={selected} review={current} phonetic={phonetic} />
    </>}
  </div>;
}

export function Correspondences({ match }: { match: ComparisonMatch }) {
  const [visited, setVisited] = useState(false);
  return <details className="report-section" onToggle={e => { if (e.currentTarget.open) setVisited(true); }}>
    <summary>Correspondences &amp; counterexamples <span>{count(match.rules.length, 'supported rule')} · {count(match.conflicts.length, 'conflict')} among included pairs</span></summary>
    {visited && <Inspector match={match} />}
  </details>;
}
