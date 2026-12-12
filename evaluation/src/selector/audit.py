"""Independently recount the held-out model decisions from the original responses."""
from collections import Counter, defaultdict
import gzip
import hashlib
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
FIX = ROOT / 'evaluation/fixtures/selector-v1'
OUT = ROOT / 'docs/verification/r3-selector'


def lines(path):
    return [json.loads(line) for line in path.read_bytes().splitlines()]


def recount():
    for split, size, failures in [('train', 48, 42), ('development', 24, 21)]:
        name = 'initial-' + split
        attempted = json.loads(gzip.decompress((OUT / (name + '.json.gz')).read_bytes()))
        scheduled = (FIX / (name + '.requests.jsonl')).read_bytes()
        assert hashlib.sha256(scheduled).hexdigest() == attempted['meta']['requestSha256']
        assert len(attempted['rows']) == size and sum('failure' in r for r in attempted['rows']) == failures
    head = (OUT / 'head.json').read_bytes()
    weights = json.loads(head)['weights']
    archive = (OUT / 'reserved.json.gz').read_bytes()
    raw = json.loads(gzip.decompress(archive))
    report = json.loads((OUT / 'reserved.json').read_bytes())
    assert hashlib.sha256(head).hexdigest() == raw['meta']['candidateSha256']
    assert hashlib.sha256(archive).hexdigest() == report['traceSha256']
    counts = defaultdict(Counter)
    schedule = lines(FIX / 'reserved.requests.jsonl')
    answers = lines(FIX / 'reserved.gold.jsonl')
    cases = lines(OUT / 'reserved.cases.jsonl')
    assert len(cases) == len(schedule) == len(answers) == len(raw['rows']) == 72
    for req, gold, case, capture in zip(schedule, answers, cases, raw['rows']):
        assert len({r['id'] for r in (req, gold, case, capture)}) == 1
        forms = [req['copy'], req['optionB'], None]
        allowed = [i for i in range(3) if i != 1 or forms[1] is not None]
        for method, field in [('qwen', 'raw'), ('candidate', 'candidate')]:
            row = counts[gold['panel'], method]
            row['cases'] += 1
            if capture.get('failure'):
                assert case[field] is None
                row['failures'] += 1
                continue
            dist = capture['response']['completion_probabilities'][0]['top_probs']
            logs = {item['token']: math.log(item['prob']) / 4 for item in dist}

            def score(i):
                offset = sum(w*x for w, x in zip(weights[i], req['features'])) if method == 'candidate' else 0
                return logs['ABC'[i]] + offset

            action = max(allowed, key=score)
            assert case[field] == action
            if action == 2:
                row['abstained'] += 1
            else:
                row['emitted'] += 1
                correct = forms[action] == gold['answer']
                row['exact' if correct else 'wrong'] += 1
                row['exactChanged'] += int(correct and forms[0] != gold['answer'])
                row['unsupported'] += int(gold['panel'] == 'unrelated')
    for (panel, method), row in counts.items():
        expected = report['counts'][f'{panel}/all/{method}']
        for key in ('cases', 'emitted', 'exact', 'exactChanged', 'wrong', 'unsupported', 'abstained', 'failures'):
            assert row[key] == expected[key], (panel, method, key)
    print('Independent Python recount matched both model actions on 72 cases and all eight panel counts.')


if __name__ == '__main__':
    recount()
