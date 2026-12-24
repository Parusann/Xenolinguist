"""Independently replay the two-donor choice and abstention experiment."""
import csv
from hashlib import sha256
import io
import json
from pathlib import Path
import sys
import unicodedata
import zipfile

ROOT = Path(__file__).resolve().parents[3]
FIX = ROOT / 'evaluation/fixtures/transfer-v1'
OUT = ROOT / 'docs/verification/r8-transfer'
sys.path.insert(0, str(ROOT / 'evaluation/src/reflex'))
from audit_observation import check, predict


def read_rows(path, digest):
    raw = path.read_bytes()
    check(path.name, sha256(raw).hexdigest(), digest)
    return [json.loads(line) for line in raw.splitlines()]


def near(a, b):
    """At most one token substitution, deletion or insertion."""
    if len(a) == len(b):
        return sum(x != y for x, y in zip(a, b)) <= 1
    shorter, longer = sorted((a, b), key=len)
    return len(longer) == len(shorter) + 1 and any(
        longer[:i] + longer[i+1:] == shorter for i in range(len(longer)))


def replay(row):
    check('input keys', sorted(row), ['anchors', 'first', 'id', 'second'])
    a, b, anchors = row['first'], row['second'], row['anchors']
    check('calibration count', len(anchors), 8)
    for item in anchors:
        check('anchor keys', sorted(item), ['first', 'second', 'target'])
        check('second donor available', item['second'] is not None, b is not None)
    first = [(p['first'], p['target']) for p in anchors]
    second = [(p['second'], p['target']) for p in anchors] if b is not None else []
    hits = sum(x == y for x, y in first), sum(x == y for x, y in second)
    pick = hits[1] > hits[0]
    chosen = b if pick else a
    emit = b is not None and near(a, b) and max(hits) >= (2 if a == b else 6)
    alignment = predict(a, first)
    alternate = predict(b, second) if second else alignment
    return dict(id=row['id'], firstHits=hits[0], secondHits=hits[1], useSecond=pick,
                first=a, second=b if second else a, alignment=alignment, alternateAlignment=alternate,
                chosen=chosen, selective=chosen if emit else None)


def panel(rows):
    def count(method):
        # Every emitted negative is unsupported, including a coincidental exact match.
        emitted = sum(p[method] is not None for p, _ in rows)
        unsupported = sum(g['panel'] != 'related' and p[method] is not None for p, g in rows)
        exact = {g['id'] for p, g in rows if g['panel'] == 'related' and p[method] == g['answer']}
        return dict(emitted=emitted, exact=len(exact), wrong=emitted - unsupported - len(exact),
                    abstained=len(rows) - emitted, unsupported=unsupported,
                    gains=len(exact - prior), losses=len(prior - exact))

    prior = {g['id'] for p, g in rows if g['panel'] == 'related' and p['first'] == g['answer']}
    gains = {g['concept'] for p, g in rows if g['panel'] == 'related'
             and g['id'] not in prior and p['chosen'] == g['answer']}
    methods = ('first', 'second', 'alignment', 'alternateAlignment', 'chosen', 'selective')
    return dict(cases=len(rows), selectedSecond=sum(p['useSecond'] for p, _ in rows),
                switched=sum(p['chosen'] != p['first'] for p, _ in rows),
                gainConcepts=len(gains), **{method: count(method) for method in methods})


def group(rows):
    result = {key: panel([(p, g) for p, g in rows if g['panel'] == key])
              for key in ('related', 'cross', 'mismatch')}
    result['eligible'] = panel([(p, g) for p, g in rows if g['panel'] == 'related'
                                and g['secondaryId'] is not None])
    return result


def breakdown(rows, key):
    buckets = {}
    for prediction, label in rows:
        if label['panel'] == 'related':
            buckets.setdefault(key(prediction, label), []).append((prediction, label))
    return {name: panel(items) for name, items in buckets.items()}


def criteria(overall, families):
    def leads(p):
        return p['chosen']['exact'] > max(p[k]['exact'] for k in
                                          ('first', 'second', 'alignment', 'alternateAlignment'))

    related = overall['related']
    selective = related['selective']
    no_decline = all(group['related']['chosen']['exact'] >= group['related']['first']['exact']
                     for group in families.values())
    return dict(forced=leads(related) and leads(overall['eligible']) and related['gainConcepts'] >= 2
                and no_decline,
                coverage=10 * selective['emitted'] >= related['cases'],
                precision=selective['emitted'] > 0 and 5 * selective['exact'] >= 3 * selective['emitted'],
                negative=all(overall[k]['selective']['unsupported'] <= 1 for k in ('cross', 'mismatch')))


def provenance(manifest, inputs, gold):
    """Trace the masked records to their CLDF rows without using the fixture builder."""
    blocked = set()
    for study in ('reflex-v1', 'selector-v1'):
        folder = FIX.parent / study
        for path in folder.glob('*.gold.jsonl'):
            blocked.update(json.loads(line)['concept'] for line in path.read_bytes().splitlines())
        for path in folder.glob('*.inputs.jsonl'):
            for line in path.read_bytes().splitlines():
                blocked.update(a['id'][1:] for a in json.loads(line).get('anchors', []))
    digest = sha256(b''.join(json.dumps(c).encode() + b'\n' for c in sorted(blocked))).hexdigest()
    check('blocked inventory', [len(blocked), manifest['blockedConcepts'], manifest['blockedHash']],
          [276, 276, digest])
    pools = [set(manifest[name]) for name in ('calibration', 'decoys', 'queries')]
    calibration, decoys, queries = pools
    check('partition sizes', [len(p) for p in pools] + [len(set.union(*pools) - blocked)], [32, 10, 31, 73])

    records, codes, sets = {}, {}, {}
    for key in ('turkic', 'tungusic'):
        with zipfile.ZipFile(FIX / 'upstream' / (key + '.zip')) as archive:
            def table(name):
                raw = archive.read('cldf/' + name + '.csv')
                return csv.DictReader(io.StringIO(raw.decode('utf-8-sig'), newline=''))

            concepts = {r['ID']: r['Concepticon_ID'] for r in table('parameters')}
            for r in table('languages'):
                if r['ID'] in manifest['languages'][key]:
                    code = r['Glottocode'].strip()
                    check('language identity', [code, r['Family']], [manifest['languages'][key][r['ID']], key.title()])
                    codes[key + '/' + r['ID']] = code
            for r in table('forms'):
                tokens = [unicodedata.normalize('NFC', s) for s in r['Segments'].split()]
                records[key + '/' + r['ID']] = (key + '/' + r['Language_ID'], concepts[r['Parameter_ID']], tokens)
            for r in table('cognates'):
                if r['Doubt'] == 'false' and r['Cognate_Detection_Method'] == 'expert':
                    sets[key + '/' + r['Form_ID']] = r['Cognateset_ID']
    check('distinct Glottocodes', len(set(codes.values()) - {''}), len(codes))
    related = {g['id']: g for g in gold if g['panel'] == 'related'}
    hidden = {g['targetRecord'] for g in related.values()}
    check('unique related targets', len(hidden), len(related))
    visible, matches = set(), set()
    for item, g in zip(inputs, gold):
        uid, cid, kind = g['id'], g['concept'], g['panel']
        a, b, target = g['primaryId'], g['secondaryId'], g['targetId']
        check(uid + ' target pool', cid in queries, True)
        check(uid + ' distinct languages', len({codes[x] for x in (a, b, target) if x}), 2 + int(b is not None))
        check(uid + ' target family', target.split('/')[0], g['family'].lower())
        donor_key = a.split('/')[0]
        check(uid + ' cross-family', donor_key != g['family'].lower(), kind == 'cross')
        if b:
            check(uid + ' donor family', b.split('/')[0], donor_key)
        ref = related[g['matchedId']]
        check(uid + ' matched target', g['targetRecord'], ref['targetRecord'])
        matches.add((kind, g['matchedId']))
        if kind == 'related':
            check('related identity', g['matchedId'], uid)
        elif not b or not ref['secondaryId']:
            raise ValueError('Unpaired control ' + uid)
        if kind == 'mismatch':
            check(uid + ' matched languages', [a, b], [ref['primaryId'], ref['secondaryId']])
            check(uid + ' matched calibration', g['calibration'], ref['calibration'])
            check(uid + ' distinct decoys', len({g['primaryConcept'], g['secondaryConcept']} & decoys), 2)
        else:
            check(uid + ' donor concepts', [g['primaryConcept'], g['secondaryConcept']], [cid, cid if b else None])
        check(uid + ' target', records[g['targetRecord']], (target, cid, g['answer']))
        check(uid + ' first', records[g['primaryRecord']], (a, g['primaryConcept'], item['first']))
        visible.add(g['primaryRecord'])
        if b:
            check(uid + ' second', records[g['secondaryRecord']], (b, g['secondaryConcept'], item['second']))
            visible.add(g['secondaryRecord'])
            if kind != 'mismatch':
                check(uid + ' donor set', sets[g['primaryRecord']], sets[g['secondaryRecord']])
        if kind == 'related':
            check(uid + ' target set', sets[g['targetRecord']], sets[g['primaryRecord']])
        check(uid + ' calibration size', [len(g['calibration']),
              len({r['concept'] for r in g['calibration']} & calibration)], [8, 8])
        for r, example in zip(g['calibration'], item['anchors']):
            for role, lang in [('first', a), ('second', b), ('target', target)]:
                if lang:
                    visible.add(r[role])
                    check(uid + ' ' + role, records[r[role]], (lang, r['concept'], example[role]))
                    if role != 'target' or kind != 'cross':
                        check(uid + ' calibration set', sets[r[role]], sets[r['first']])
    check('unique controls', len(matches), len(gold))
    check('target exposure', sorted(hidden & visible), [])


def audit():
    manifest = json.loads((FIX / 'manifest.json').read_bytes())
    report = json.loads((OUT / 'report.json').read_bytes())
    for name in ('inputs', 'gold'):
        check(name, report[name], manifest[name])
    inputs = read_rows(FIX / 'inputs.jsonl', manifest['inputs'])
    predictions = [replay(row) for row in inputs]
    saved = read_rows(OUT / 'predictions.jsonl', report['predictions'])
    check('prediction count', len(saved), len(inputs))
    check('unique inputs', len({r['id'] for r in inputs}), len(inputs))
    for row, prediction in zip(saved, predictions):
        check(prediction['id'], row, prediction)

    gold = read_rows(FIX / 'gold.jsonl', manifest['gold'])
    check('ordered labels', [g['id'] for g in gold], [p['id'] for p in predictions])
    for item, g in zip(inputs, gold):
        check('secondary identity', g['secondaryId'] is not None, item['second'] is not None)
    check('panels', sorted({g['panel'] for g in gold}), ['cross', 'mismatch', 'related'])
    check('families', sorted({g['family'] for g in gold}), ['Tungusic', 'Turkic'])
    provenance(manifest, inputs, gold)
    rows = list(zip(predictions, gold))
    overall = group(rows)
    families = {name: group([(p, g) for p, g in rows if g['family'] == name])
                for name in ('Turkic', 'Tungusic')}
    check('count', manifest['cases'], len(rows))
    for family, groups in families.items():
        counts = {'paired' if k == 'eligible' else k: result['cases'] for k, result in groups.items()}
        check(family, manifest['counts'][family], counts)
        if counts['related'] < 20 or min(counts.values()) < 10:
            raise ValueError('Insufficient examples for ' + family)
    check('overall', report['overall'], overall)
    check('families', report['families'], families)
    concepts = breakdown(rows, lambda p, g: g['concept'])
    donors = breakdown(rows, lambda p, g: g['secondaryId'] if p['useSecond'] else g['primaryId'])
    for name, groups in [('concepts', concepts), ('donors', donors)]:
        check(name, sorted(report[name]), sorted(groups))
        for key, counts in groups.items():
            check(f'{name}.{key}', report[name][key], counts)
    gates = criteria(overall, families)
    check('criteria', report['criteria'], gates)
    check('advance', report['advance'], all(gates.values()))
    print(f'R8 audit matched all {len(rows)} predictions, {len(concepts)} concepts, '
          f'{len(donors)} selected donors, both families and the decision.')


if __name__ == '__main__':
    audit()
