"""Describe structural limits of the frozen rule after scoring. No new predictions."""
from collections import Counter
import json
from audit import FIX, OUT, check, cues, outcomes, read_rows, word


def category(source, answer):
    """Classify misses in order. Ignore the availability of supporting words here."""
    if source == answer:
        return 'copied'
    if len(source) != len(answer):
        return 'length'
    counts = Counter(source)
    changed = {t for t, y in zip(source, answer) if t != y}
    if any(counts[t] == 1 for t in changed):
        return 'singleton'
    if any(len({y for t, y in zip(source, answer) if t == x}) == 1 for x in changed):
        return 'uniform'
    return 'expressible'


def witnesses(item, answer):
    """A generous diagnostic. Any one matching cue in a uniquely aligned word suffices."""
    source = item['source']
    _, options = outcomes(source, answer)
    pairs = [(j, i) for i, t in enumerate(source) for j in range(i)
             if t == source[j] and options[i].isdisjoint(options[j])]
    visible = [set() for _ in source]
    for anchor in item['anchors']:
        donor = anchor['source']
        unique, targets = outcomes(donor, anchor['target'])
        if unique:
            for j, outputs in enumerate(targets):
                local = set(cues(donor, j))
                for i in range(len(source)):
                    if local.intersection(cues(source, i)):
                        visible[i].update(outputs - {None})
    covered = [seen & possible for seen, possible in zip(visible, options)]
    return pairs, visible, covered


def inventory():
    report = json.loads((OUT / 'report.json').read_bytes())
    inputs = read_rows(FIX / 'inputs.jsonl', report['inputs'])
    labels = read_rows(FIX / 'gold.jsonl', report['gold'])
    saved = read_rows(OUT / 'predictions.jsonl', report['predictions'])
    check('labels', [g['id'] for g in labels], [q['id'] for q in inputs])
    check('predictions', [p['id'] for p in saved], [q['id'] for q in inputs])
    counts = Counter()
    reachable = []
    for item, g, p in zip(inputs, labels, saved):
        if g['panel'] != 'related':
            continue
        source, answer = item['source'], g['answer']
        group = category(source, answer)
        counts[group] += 1
        counts['alignmentOnly'] += source != answer and word(p['alignment']) == answer
        counts['copyOnly'] += source == answer and word(p['alignment']) != answer
        pairs, visible, covered = witnesses(item, answer)
        if pairs:
            counts['divergent'] += 1
            counts['either'] += any(covered[i] or covered[j] for i, j in pairs)
            counts['substitution'] += any(covered[k] - {source[k]} for pair in pairs for k in pair)
            counts['both'] += any(covered[i] and covered[j] for i, j in pairs)
        if group == 'expressible':
            reachable.append(g['id'])
            changes = [i for i, token in enumerate(source) if token != answer[i]]
            counts['needed'] += len(changes)
            counts['witnessed'] += sum(answer[i] in visible[i] for i in changes)
    check('structural inventory', dict(counts), dict(copied=57, length=38, singleton=26, uniform=2,
          expressible=3, alignmentOnly=3, copyOnly=1, divergent=24, either=12, substitution=1, both=0,
          needed=4, witnessed=0))
    check('expressible cases', reachable, ['825bc936e8e251944dae', '323821918d00b8c81eb0', 'dff94f0547192f4209da'])
    print('R10 post-scoring inventory', dict(counts))


if __name__ == '__main__':
    inventory()
