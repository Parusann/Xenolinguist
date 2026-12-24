"""Reconstruct R5 choices, counterfactual predictions and counts from development data."""
from collections import Counter, defaultdict
from fractions import Fraction
from hashlib import sha256
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / 'docs/verification/r5-observation'


def lines(path):
    return [json.loads(line) for line in path.read_bytes().splitlines()]


def check(label, actual, expected):
    # JSON booleans and numbers must stay distinct, including inside arrays.
    if json.dumps(actual, sort_keys=True) != json.dumps(expected, sort_keys=True):
        raise ValueError(f'{label}: got {actual!r}, expected {expected!r}')


def development(digests):
    def load(name):
        path = ROOT / 'evaluation/fixtures' / name
        check(name, digests[name], sha256(path.read_bytes()).hexdigest())
        return lines(path)

    inputs = load('reflex-v1/development.inputs.jsonl')
    pairs = {p['pairId']: [(a['source'], a['target']) for a in p['anchors']]
             for p in inputs if 'anchors' in p}
    gold = {g['id']: g for g in load('reflex-v1/development.gold.jsonl')}
    for q in inputs:
        if q.get('anchorLimit') == 48:
            yield q['source'], pairs[q['pairId']], gold[q['id']]

    labels = {g['id']: g for g in load('selector-v1/development.labels.jsonl')}
    for request in load('selector-v1/development.requests.jsonl')[-8:]:
        prompt = json.loads(request['messages'][1]['content'])
        yield prompt['query'], prompt['pairs'], labels[request['id']]


def mappings(source, target):
    """One vote per distinct source/target mapping within each anchor."""
    costs = [list(range(len(target) + 1))]
    for i, a in enumerate(source, 1):
        row = [i]
        for j, b in enumerate(target, 1):
            row.append(min(costs[-1][j-1] + (a != b), costs[-1][j] + 1, row[-1] + 1))
        costs.append(row)

    # Backtrack diagonal before deletion before insertion. Insertions cast no vote.
    votes = set()
    i, j = len(source), len(target)
    while i:
        if j and costs[i][j] == costs[i-1][j-1] + (source[i-1] != target[j-1]):
            i, j = i - 1, j - 1
            votes.add((source[i], target[j]))
        elif costs[i][j] == costs[i-1][j] + 1:
            i -= 1
            votes.add((source[i], None))
        else:
            j -= 1
    return votes


def predict(query, anchors):
    votes = defaultdict(Counter)
    for source, target in anchors:
        for a, b in mappings(source, target):
            votes[a][b] += 1
    form = []
    for token in query:
        counts = votes[token]
        if not counts:
            form.append(token)
            continue
        best = max(counts.values())
        winners = [b for b, count in counts.items() if count == best]
        if len(winners) > 1 and token not in winners:
            return None
        mapped = token if token in winners else winners[0]
        if mapped is not None:
            form.append(mapped)
    return form or None


def replay(query, anchors, gold):
    known, options = anchors[:2], anchors[2:]
    weights = {t: 6 // (1 + sum(t in src for src, _ in known)) for t in set(query)}
    scores = [sum(weights.get(t, 0) for t in set(src)) for src, _ in options]
    ranks = [sha256(f"r5-random-v1/{gold['id']}/{i}".encode()).digest() for i in range(len(options))]
    active = min(range(len(options)), key=lambda i: (-scores[i], ranks[i]))
    random = ranks.index(min(ranks))
    return dict(id=gold['id'], panel=gold['panel'], query=query, answer=gold['answer'],
                donors=[src for src, _ in options],
                scores=scores, active=active, random=random, before=predict(query, known),
                after=[predict(query, known + [a]) for a in options])


def recount(rows):
    # Every prediction is reconstructed. A failure marker already fails the case check.
    summary = Counter(cases=len(rows), failures=0)
    arms = defaultdict(lambda: Counter(failures=0))
    uniform = Fraction()
    for row in rows:
        related = row['panel'] == 'related'
        answer, after = row['answer'], row['after']
        initial = related and row['before'] == answer
        hits = after.count(answer) if related else 0
        uniform += Fraction(hits, len(after))
        summary['offers'] += len(after)
        summary['differentChoices'] += row['active'] != row['random']
        summary['opportunities'] += not initial and hits > 0
        summary['attainableChanges'] += hits > 0 and row['query'] != answer
        summary['noUsefulOption'] += related and not initial and not hits
        summary['atRisk'] += initial and hits < len(after)
        summary['unavoidableLosses'] += initial and not hits
        for name, form in [('before', row['before']), ('copy', row['query']),
                           ('active', after[row['active']]), ('random', after[row['random']])]:
            counts = arms[name]
            hit = related and form == answer
            counts['exact'] += hit
            counts['emitted'] += form is not None
            counts['abstained'] += form is None
            counts['wrong'] += related and form is not None and not hit
            counts['unsupported'] += not related and form is not None
            counts['changed'] += hit and row['query'] != answer
            counts['gains'] += hit and not initial
            counts['losses'] += initial and not hit
    rounded = round(float(uniform), 6)
    return dict(summary, **arms, uniformExact=int(rounded) if rounded.is_integer() else rounded)


def criteria(panels):
    main = [panels['related'], panels['sensitivity']]
    controls = panels['unrelated']
    return dict(
        improvesExact=all(p['active']['exact'] > p['uniformExact'] and
                          all(p['active']['exact'] > p[arm]['exact'] for arm in ('copy', 'before', 'random'))
                          for p in main),
        limitsWrong=all(p['active']['wrong'] <= p[arm]['wrong'] for p in main for arm in ('before', 'random')),
        limitsUnsupported=all(controls['active']['unsupported'] <= controls[arm]['unsupported']
                              for arm in ('before', 'random')),
        complete=all(panel['failures'] == 0 for panel in panels.values()),
    )


def audit():
    report = json.loads((OUT / 'report.json').read_bytes())
    cases = lines(OUT / 'cases.jsonl')
    archive = {row['id']: row for row in cases}
    check('unique archive cases', [len(cases), len(archive)], [135, 135])
    panels = defaultdict(list)
    for query, anchors, gold in development(report['inputs']):
        row = replay(query, anchors, gold)
        saved = archive.pop(row['id'])
        for key, value in row.items():
            check(f"{row['id']}.{key}", saved[key], value)
        panels[row['panel']].append(row)
        if row['panel'] == 'related' and all(src != query for src, _ in anchors[2:]):
            panels['sensitivity'].append(row)
    check('unmatched archive cases', list(archive), [])
    check('panel sizes', {p: len(rows) for p, rows in panels.items()},
          {'related': 127, 'unrelated': 8, 'sensitivity': 125})
    check('caseSha256', report['caseSha256'], sha256((OUT / 'cases.jsonl').read_bytes()).hexdigest())
    summaries = {name: recount(rows) for name, rows in panels.items()}
    for name, summary in summaries.items():
        for key, value in summary.items():
            check(f'{name}.{key}', report[name][key], value)
    gates = criteria(summaries)
    check('criteria', report['criteria'], gates)
    check('advance', report['advance'], all(gates.values()))
    print(f"R5 audit matched {len(cases)} cases, {sum(len(r['after']) for r in cases)} "
          "single observations and all three panel recounts.")


if __name__ == '__main__':
    audit()
