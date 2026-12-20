"""Independently check the post-hoc R5 limits on the related development cases."""
from itertools import combinations, islice
import json

from audit_observation import OUT, check, development, mappings, predict


def feasibility(query, answer, anchors):
    """Choose whole token types to delete. The remaining positions force every mapping."""
    tokens = set(query)
    allowed = {(token, token) for token in tokens}
    for source, target in anchors:
        allowed.update(mappings(source, target))
    possible = False
    for count in range(min(len(tokens), len(query) - len(answer)) + 1):
        for deleted in combinations(tokens, count):
            kept = [token for token in query if token not in deleted]
            if len(kept) != len(answer):
                continue
            assignment = set(zip(kept, answer)) | {(token, None) for token in deleted}
            # More pairs than source types means a repeated token would map inconsistently.
            if len(assignment) != len(tokens):
                continue
            possible = True
            if assignment <= allowed:
                return True, True
    return possible, False


def limits(query, anchors, gold):
    check(gold['id'], gold['panel'], 'related')
    answer = gold['answer']
    possible, supported = feasibility(query, answer, anchors)
    pairs = hits = 0
    for a, b in combinations(anchors[2:], 2):
        pairs += 1
        hits += predict(query, anchors[:2] + [a, b]) == answer
    return dict(id=gold['id'], pairs=pairs, hits=hits, possible=possible, supported=supported)


def audit():
    inputs = json.loads((OUT / 'report.json').read_bytes())['inputs']
    rows = json.loads((OUT / 'limits.json').read_bytes())
    cases = list(islice(development(inputs), 127))
    check('related case counts', [len(rows), len(cases)], [127, 127])
    for row, (query, anchors, gold) in zip(rows, cases):
        check(gold['id'], row, limits(query, anchors, gold))
    print(f"R5 limits matched {len(rows)} cases and {sum(r['pairs'] for r in rows)} pairs of observations.")


if __name__ == '__main__':
    audit()
