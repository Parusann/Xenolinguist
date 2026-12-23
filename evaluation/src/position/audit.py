"""Replay R10 predictions and audit position support using the full optimal-path graph."""
from collections import Counter, defaultdict
import csv
from hashlib import sha256
import io
import json
from pathlib import Path
import sys
import unicodedata
import zipfile

ROOT = Path(__file__).resolve().parents[3]
FIX = ROOT / 'evaluation/fixtures/position-v1'
OUT = ROOT / 'docs/verification/r10-position'
sys.path.insert(0, str(ROOT / 'evaluation/src/reflex'))
from audit_observation import check, mappings


def read_rows(path, digest):
    raw = path.read_bytes()
    check(path.name, sha256(raw).hexdigest(), digest)
    return [json.loads(line) for line in raw.splitlines()]


def costs(source, target):
    matrix = [list(range(len(target) + 1))]
    for i, token in enumerate(source, 1):
        last, row = matrix[-1], [i]
        for j, other in enumerate(target, 1):
            row.append(min(last[j-1] + (token != other), last[j] + 1, row[-1] + 1))
        matrix.append(row)
    return matrix


def outcomes(source, target):
    """Find optimal steps using independent minimum prefix and suffix costs."""
    prefix, suffix = costs(source, target), costs(source[::-1], target[::-1])
    m, n, best = len(source), len(target), prefix[-1][-1]
    outputs = [set() for _ in source]
    steps = 0
    for i, token in enumerate(source):
        for j in range(n + 1):
            if prefix[i][j] + 1 + suffix[m-i-1][n-j] == best:
                outputs[i].add(None)
                steps += 1
            if j < n and prefix[i][j] + (token != target[j]) + suffix[m-i-1][n-j-1] == best:
                outputs[i].add(target[j])
                steps += 1
    # One optimal source-consuming step per position fixes all intervening insertions.
    # Count distinct steps even when two different paths produce the same token.
    return steps == m, outputs


def alignment(source, anchors):
    votes = defaultdict(Counter)
    for anchor in anchors:
        for x, y in mappings(anchor['source'], anchor['target']):
            votes[x][y] += 1
    result = []
    for token in source:
        counts = votes[token] or {token: 1}
        winners = [x for x in counts if counts[x] == max(counts.values())]
        if len(winners) > 1 and token not in winners:
            return None
        result.append(token if token in winners else winners[0])
    return result if any(result) else None


def cues(word, i):
    return (word[i], 'left', word[i-1] if i else None), (
        word[i], 'right', word[i+1] if i+1 < len(word) else None)


def majorities(anchors):
    observations = defaultdict(lambda: defaultdict(dict))
    for index, anchor in enumerate(anchors):
        spelling = tuple(anchor['source'])
        unique, outputs = outcomes(spelling, anchor['target'])
        if unique:
            for i, (token,) in enumerate(outputs):
                for cue in cues(spelling, i):
                    observations[cue][spelling].setdefault(token, index)

    winners = {}
    for cue, spellings in observations.items():
        votes = defaultdict(list)
        for options in spellings.values():
            if len(options) == 1:
                (token, anchor), = options.items()
                votes[token].append(anchor)
        total = sum(map(len, votes.values()))
        for token, witnesses in votes.items():
            if 2 * len(witnesses) > total:
                winners[cue] = (token, sorted(witnesses))
    return winners


def replay(row):
    check('query fields', sorted(row), ['anchors', 'id', 'source'])
    source, anchors = row['source'], row['anchors']
    for item in anchors:
        check('calibration fields', sorted(item), ['source', 'target'])
    winners = majorities(anchors)
    context, evidence = source.copy(), []
    for token, count in Counter(source).items():
        if count < 2:
            continue
        proposals, witnesses, words = {}, [], set()
        for i, value in enumerate(source):
            if value != token:
                continue
            left, right = cues(source, i)
            outputs = {winners[k][0] for k in (left, right) if k in winners}
            if len(outputs) != 1 or None in outputs:
                break
            proposals[i] = outputs.pop()
            a, b = (winners.get(k, (None, []))[1] for k in (left, right))
            words.update(tuple(anchors[j]['source']) for j in a + b)
            witnesses.append(dict(index=i, left=a, right=b))
        if len(proposals) == count and len(set(proposals.values())) >= 2 and len(words) >= 2:
            for i, proposed in proposals.items():
                context[i] = proposed
            evidence.extend(witnesses)
    return dict(id=row['id'], copy=source, alignment=alignment(source, anchors), context=context,
                evidence=sorted(evidence, key=lambda e: e['index']))


METHODS = ('copy', 'alignment', 'context')


def word(prediction):
    return None if prediction is None else [token for token in prediction if token is not None]


def related(rows):
    def blank():
        return dict(supported=0, ambiguous=0, contradicted=0)

    scores = {method: dict(exact=0, wrong=0, abstained=0, edits=0,
                           positions=blank(), changes=blank(), repeated=blank()) for method in METHODS}
    novel, divergent = set(), 0
    for p, g in rows:
        source, answer = p['copy'], g['answer']
        _, outputs = outcomes(source, answer)
        counts = Counter(source)
        divergent += any(source[i] == source[j] and outputs[i].isdisjoint(outputs[j])
                         for i in range(len(source)) for j in range(i))
        hits = set()
        for method, score in scores.items():
            form = word(p[method])
            if form is None:
                score['abstained'] += 1
                continue
            if form == answer:
                hits.add(method)
            score['exact' if form == answer else 'wrong'] += 1
            score['edits'] += costs(form, answer)[-1][-1]
            for token, proposed, possible in zip(source, p[method], outputs):
                status = ('contradicted' if proposed not in possible else
                          'supported' if len(possible) == 1 else 'ambiguous')
                score['positions'][status] += 1
                if token != proposed:
                    score['changes'][status] += 1
                if counts[token] > 1:
                    score['repeated'][status] += 1
        if hits == {'context'}:
            novel.add(g['concept'])
    return dict(cases=len(rows), concepts=len({g['concept'] for _, g in rows}), divergent=divergent,
                newConcepts=len(novel), **scores)


def group(rows):
    main = [(p, g) for p, g in rows if g['panel'] == 'related']
    result = dict(related=related(main), selected=related([(p, g) for p, g in main if p['evidence']]))
    for panel in ('rotated', 'cross'):
        controls = [p for p, g in rows if g['panel'] == panel]
        result[panel] = dict(cases=len(controls))
        for method in METHODS:
            result[panel][method] = sum(p[method] is not None and word(p[method]) != p['copy']
                                        for p in controls)
    return result


def criteria(overall, families):
    def leads(panel):
        return panel['context']['exact'] > max(panel[m]['exact'] for m in ('copy', 'alignment'))

    main, selected = overall['related'], overall['selected']
    n = selected['cases']
    changes = selected['context']['changes']
    total = sum(changes.values())
    return dict(
        words=leads(main) and leads(selected) and main['newConcepts'] >= 2
        and all(f['related']['context']['exact'] >= f['related']['copy']['exact'] for f in families.values()),
        coverage=10*n >= main['cases'] and selected['concepts'] >= 5
        and all(f['selected']['cases'] >= 1 for f in families.values()),
        precision=n > 0 and 2*selected['context']['exact'] >= n,
        positions=total > 0 and 3*changes['supported'] >= 2*total and 5*changes['contradicted'] <= total
        and selected['context']['repeated']['contradicted'] < selected['copy']['repeated']['contradicted'],
        controls=all(overall[k]['cases'] > 0 and overall[k]['context'] <= 1 for k in ('rotated', 'cross')))


FAMILY = {'alor': 'Timor-Alor-Pantar', 'pama': 'Pama-Nyungan'}


def partitions(manifest):
    blocked = set()
    for study in ('reflex-v1', 'selector-v1'):
        for path in (FIX.parent / study).glob('*.gold.jsonl'):
            blocked.update(json.loads(line)['concept'] for line in path.read_bytes().splitlines())
        for path in (FIX.parent / study).glob('*.inputs.jsonl'):
            for line in path.read_bytes().splitlines():
                blocked.update(a['id'][1:] for a in json.loads(line).get('anchors', []))
    prior = json.loads((FIX.parent / 'transfer-v1/manifest.json').read_bytes())
    blocked.update(*[prior[k] for k in ('queries', 'calibration', 'decoys')])
    digest = sha256(b''.join(json.dumps(c).encode() + b'\n' for c in sorted(blocked))).hexdigest()
    check('blocked concepts', [len(blocked), manifest['blockedConcepts'], manifest['blockedHash']],
          [349, 349, digest])
    calibration, queries = set(manifest['calibration']), set(manifest['queries'])
    check('distinct fresh concepts', [len(calibration), len(queries), len((calibration | queries) - blocked)],
          [180, 121, 301])
    return calibration, queries


def inventory(manifest):
    """Decode the pinned tables directly, avoiding the schedule builder."""
    codes, records, sets = {}, {}, {}
    for key, family in FAMILY.items():
        prefix = key + '/'
        with zipfile.ZipFile(FIX / 'upstream' / (key + '.zip')) as archive:
            def table(name):
                raw = archive.read('cldf/' + name + '.csv')
                return csv.DictReader(io.StringIO(raw.decode('utf-8-sig'), newline=''))

            for r in table('languages'):
                if r['ID'] in manifest['languages'][key]:
                    code = r['Glottocode'].strip()
                    check('language', [r['Family'], code, r['ID'] == 'protoalorpantar'],
                          [family, manifest['languages'][key][r['ID']], False])
                    codes[prefix + r['ID']] = code
            concepts = {r['ID']: r['Concepticon_ID'] for r in table('parameters')}
            groups = defaultdict(list)
            for r in table('cognates'):
                groups[r['Form_ID']].append(r)
            seen = Counter()
            for r in table('forms'):
                lang, cid = prefix + r['Language_ID'], concepts[r['Parameter_ID']]
                seen[lang, cid] += 1
                judgments = groups[r['ID']]
                if r['Loan'] == 'true' or len(judgments) != 1 or lang not in codes:
                    continue
                j = judgments[0]
                tokens = [unicodedata.normalize('NFC', s) for s in r['Segments'].split()]
                if (j['Doubt'] == 'false' and j['Cognate_Detection_Method'] == 'expert'
                        and j['Cognateset_ID'].strip() not in {'', '0', '?', '-'} and 1 <= len(tokens) <= 48
                        and all(t not in {'?', '+', '_'} and '/' not in t for t in tokens)):
                    uid = prefix + r['ID']
                    records[uid] = (lang, cid, tokens)
                    sets[uid] = j['Cognateset_ID']
            for uid, (lang, cid, _) in list(records.items()):
                if lang.startswith(prefix) and seen[lang, cid] != 1:
                    del records[uid]
    check('distinct languages', len(set(codes.values()) - {''}), len(codes))
    return records, sets


def provenance(manifest, inputs, gold):
    calibration, queries = partitions(manifest)
    records, sets = inventory(manifest)
    main = {g['id']: g for g in gold if g['panel'] == 'related'}
    hidden = {g['targetRecord'] for g in main.values()}
    check('unique targets', len(hidden), len(main))
    rotated = {g['matchedId'] for g in gold if g['panel'] == 'rotated'}
    check('rotation coverage', sorted(rotated), sorted(main))
    check('unique controls', len({(g['panel'], g['matchedId']) for g in gold}), len(gold))
    visible = set()
    for item, g in zip(inputs, gold):
        uid, cid, panel = g['id'], g['concept'], g['panel']
        a, b = g['sourceId'], g['targetId']
        ref, src, dst = main[g['matchedId']], g['sourceRecord'], g['targetRecord']
        key = a.split('/')[0]
        check(uid + ' languages', [a != b, key != b.split('/')[0], FAMILY[key]], [True, panel == 'cross', g['family']])
        check(uid + ' repeated query', [cid in queries, len(set(item['source'])) < len(item['source'])], [True, True])
        check(uid + ' source', records[src], (a, cid, item['source']))
        check(uid + ' matched source', src, ref['sourceRecord'])
        visible.add(src)
        anchors, pairs = item['anchors'], g['calibration']
        if panel == 'cross':
            check(uid + ' no key', [dst, g['answer']], [None, None])
            check(uid + ' control size', 8 <= len(pairs) <= len(ref['calibration']), True)
        else:
            check(uid + ' target', records[dst], (b, cid, g['answer']))
            check(uid + ' cognates', [sets[src], dst], [sets[dst], ref['targetRecord']])
            check(uid + ' pair count', 12 <= len(pairs) <= 48, True)
            if panel == 'related':
                check(uid + ' identity', uid, g['matchedId'])
            else:
                original = ref['calibration']
                check(uid + ' rotation', [(p['sourceRecord'], p['targetRecord']) for p in pairs],
                      [(x['sourceRecord'], y['targetRecord']) for x, y in zip(original, original[1:] + original[:1])])
        check(uid + ' anchor count', len(anchors), len(pairs))
        check(uid + ' distinct calibration', len({p['sourceConcept'] for p in pairs} & calibration), len(pairs))
        for anchor, pair in zip(anchors, pairs):
            i, j = pair['sourceRecord'], pair['targetRecord']
            visible.update((i, j))
            check(uid + ' donor', records[i], (a, pair['sourceConcept'], anchor['source']))
            check(uid + ' reference', records[j], (b, pair['targetConcept'], anchor['target']))
            check(uid + ' fresh donor form', anchor['source'] != item['source'], True)
            check(uid + ' matched concepts', pair['sourceConcept'] == pair['targetConcept'], panel != 'rotated')
            if panel == 'related':
                check(uid + ' anchor cognates', sets[i], sets[j])
    check('hidden records', sorted(hidden & visible), [])


def audit():
    manifest = json.loads((FIX / 'manifest.json').read_bytes())
    report = json.loads((OUT / 'report.json').read_bytes())
    inputs = read_rows(FIX / 'inputs.jsonl', manifest['inputs'])
    saved = read_rows(OUT / 'predictions.jsonl', report['predictions'])
    check('unique schedule', [len(inputs), len(saved), len({q['id'] for q in inputs})], [manifest['cases']] * 3)
    for query, prediction in zip(inputs, saved):
        check(query['id'], prediction, replay(query))

    gold = read_rows(FIX / 'gold.jsonl', manifest['gold'])
    check('ordered labels', [g['id'] for g in gold], [q['id'] for q in inputs])
    check('families', sorted({g['family'] for g in gold}), sorted(FAMILY.values()))
    check('panels', sorted({g['panel'] for g in gold}), ['cross', 'related', 'rotated'])
    provenance(manifest, inputs, gold)
    rows = list(zip(saved, gold))
    overall = group(rows)
    families = {name: group([(p, g) for p, g in rows if g['family'] == name]) for name in FAMILY.values()}
    for family, groups in families.items():
        counts = {k: groups[k]['cases'] for k in ('related', 'rotated', 'cross')}
        check(family, manifest['counts'][family], counts)
        check(family + ' minimum', min(counts.values()) >= 20, True)
    gates = criteria(overall, families)
    expected = dict(inputs=manifest['inputs'], gold=manifest['gold'], predictions=report['predictions'],
                    overall=overall, families=families, criteria=gates, advance=all(gates.values()))
    for key, value in expected.items():
        check(key, report[key], value)
    check('report fields', sorted(report), sorted(expected))
    print(f'R10 audit matched {len(rows)} predictions, anchor witnesses, source records, '
          'all method counts by family and the decision.')


if __name__ == '__main__':
    audit()
