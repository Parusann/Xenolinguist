"""Build the R8 two-donor schedule and separate scorer key. No predictor runs here."""
import argparse
from collections import defaultdict
import csv
import io
import json
from pathlib import Path
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'src/reflex'))
from prepare import encode, rank, read_source, save, sha

FIX = ROOT / 'fixtures/transfer-v1'
FAMILY = {'turkic': 'Turkic', 'tungusic': 'Tungusic'}
BLOCKED_HASH = 'b5640e39636ea5cfa6f9a74ac0de77321148f4a55ad5081e2e4321bada357a2d'


def blocked_concepts():
    prior = set()
    for study, split in [('reflex-v1', 'development'), ('reflex-v1', 'reserved'), ('selector-v1', 'reserved')]:
        folder = ROOT / 'fixtures' / study
        for line in (folder / (split + '.inputs.jsonl')).read_bytes().splitlines():
            prior.update(a['id'][1:] for a in json.loads(line).get('anchors', []))
        for line in (folder / (split + '.gold.jsonl')).read_bytes().splitlines():
            prior.add(json.loads(line)['concept'])
    if len(prior) != 276 or sha(encode(sorted(prior))) != BLOCKED_HASH:
        raise ValueError('Prior concept inventory changed')
    return prior


def include(form, judgment, units):
    return (form['Loan'] != 'true' and judgment['Cognateset_ID'].strip() not in ('', '0', '?', '-')
            and all(t not in ('?', '+', '_') and '/' not in t for t in units))


def metadata(key, name):
    with zipfile.ZipFile(FIX / 'upstream' / (key + '.zip')) as z:
        with z.open('cldf/' + name + '.csv') as stream:
            return list(csv.DictReader(io.TextIOWrapper(stream, encoding='utf-8-sig', newline='')))


def sources():
    locks = json.loads((FIX / 'sources.json').read_bytes())
    tables, reasons, concepts = {}, {}, []
    varieties = defaultdict(list)
    for key, family in FAMILY.items():
        _, tables[key], reasons[key] = read_source(key, locks[key], FIX, include)
        concepts.append({p['Concepticon_ID'] for p in metadata(key, 'parameters') if p['Concepticon_ID']})
        for row in metadata(key, 'languages'):
            code = row['Glottocode'].strip()
            if code and row['Family'] == family:
                varieties[code].append((key, row['ID']))
    languages = {key: {} for key in FAMILY}
    for code, options in sorted(varieties.items()):
        key, lang = min(options, key=lambda pair: rank('r8-variety', *pair))
        languages[key][lang] = code
    fresh = sorted(set.intersection(*concepts) - blocked_concepts(), key=lambda c: rank('r8-split', c))
    if len(fresh) != 73:
        raise ValueError('Unexpected shared concept inventory')
    return tables, languages, reasons, fresh


def construct():
    tables, languages, reasons, fresh = sources()
    calibration, decoys, queries = fresh[:32], fresh[32:42], fresh[42:]
    inputs, gold = [], []
    counts = {f: dict(related=0, paired=0, mismatch=0, cross=0) for f in FAMILY.values()}
    visible, hidden = set(), set()

    def get(key, cid, lang):
        return tables[key].get(cid, {}).get(lang)

    def roles(key, cid):
        order = sorted(languages[key], key=lambda lang: rank('r8-role', key, cid, lang))
        mid = len(order) // 2
        return order[:mid], order[mid:]

    def shared(key, donor_key, target, first, second):
        """Require common cognacy only inside each dataset's own namespace."""
        result = []
        for c in calibration:
            t, a = get(key, c, target), get(donor_key, c, first)
            if not t or not a or (key == donor_key and a['set'] != t['set']):
                continue
            if second:
                b = get(donor_key, c, second)
                if not b or a['set'] != b['set']:
                    continue
            result.append(c)
        return result

    def emit(panel, key, cid, target, donor_key, first, second, c1, c2, matched=None):
        uid = rank('r8-case', key, cid, target, panel, first, second or '')[:20]
        pool = shared(key, donor_key, target, first, second)
        selected = sorted(pool, key=lambda c: rank('r8-anchor', key, cid, target, donor_key, first, second or '', c))[:8]
        if len(selected) != 8:
            raise ValueError('Incomplete calibration')

        def donor(concept, lang):
            if not lang:
                return None, None
            form = get(donor_key, concept, lang)
            record = donor_key + '/' + form['id']
            visible.add(record)
            return form['units'], record

        anchors, provenance = [], []
        for c in selected:
            a, aid = donor(c, first)
            b, bid = donor(c, second)
            t = get(key, c, target)
            tid = key + '/' + t['id']
            visible.add(tid)
            anchors.append(dict(first=a, second=b, target=t['units']))
            provenance.append(dict(concept=c, first=aid, second=bid, target=tid))
        a, aid = donor(c1, first)
        b, bid = donor(c2, second)
        answer = get(key, cid, target)
        tid = key + '/' + answer['id']
        if panel == 'related' and tid in hidden:
            raise ValueError('Repeated primary target')
        hidden.add(tid)
        inputs.append(dict(id=uid, first=a, second=b, anchors=anchors))
        gold.append(dict(id=uid, panel=panel, family=FAMILY[key], concept=cid, answer=answer['units'],
                         primaryId=donor_key + '/' + first, secondaryId=donor_key + '/' + second if second else None,
                         targetId=key + '/' + target, matchedId=matched or uid, primaryConcept=c1,
                         secondaryConcept=c2 if second else None, primaryRecord=aid, secondaryRecord=bid,
                         targetRecord=tid, calibration=provenance))
        counts[FAMILY[key]][panel] += 1
        if panel == 'related' and second:
            counts[FAMILY[key]]['paired'] += 1
        return uid

    def controls(key, cid, target, first, second, related):
        wrong = [(u, v) for u in decoys if get(key, u, first)
                 for v in decoys if u != v and get(key, v, second)]
        if wrong:
            u, v = min(wrong, key=lambda pair: rank('r8-decoy', related, *pair))
            emit('mismatch', key, cid, target, key, first, second, u, v, related)
        other = next(k for k in FAMILY if k != key)
        donors = [d for d in roles(other, cid)[0] if get(other, cid, d)]
        outside = [(a, b) for a in donors for b in donors
                   if a != b and get(other, cid, a)['set'] == get(other, cid, b)['set']
                   and len(shared(key, other, target, a, b)) >= 8]
        if outside:
            a, b = min(outside, key=lambda pair: rank('r8-cross', key, cid, target, *pair))
            emit('cross', key, cid, target, other, a, b, cid, cid, related)

    for key in FAMILY:
        for cid in queries:
            donors, targets = roles(key, cid)
            added = 0
            for target in sorted(targets, key=lambda t: rank('r8-target', key, cid, t)):
                t = get(key, cid, target)
                if not t:
                    continue
                eligible = [d for d in donors if get(key, cid, d) and get(key, cid, d)['set'] == t['set']
                            and len(shared(key, key, target, d, None)) >= 8]
                if not eligible:
                    continue
                first = min(eligible, key=lambda a: rank('r8-first', key, cid, target, a))
                others = [d for d in eligible if d != first and len(shared(key, key, target, first, d)) >= 8]
                second = min(others, key=lambda b: rank('r8-second', key, cid, target, first, b), default=None)
                related = emit('related', key, cid, target, key, first, second, cid, cid)
                if second:
                    controls(key, cid, target, first, second, related)
                added += 1
                if added == 2:
                    break

    by_id = {row['id']: row for row in gold}
    if len(by_id) != len(inputs) or hidden & visible:
        raise ValueError('Case ID collision or exposure of a hidden target')
    inputs.sort(key=lambda r: rank('r8-order', r['id']))
    data = encode(inputs)
    labels = encode([by_id[r['id']] for r in inputs])
    manifest = dict(format='r8-transfer-v1', inputs=sha(data), gold=sha(labels), cases=len(inputs),
                    counts=counts, blockedConcepts=276, blockedHash=BLOCKED_HASH,
                    calibration=calibration, decoys=decoys, queries=queries, languages=languages, sourceRows=reasons)
    return {'inputs.jsonl': data, 'gold.jsonl': labels, 'manifest.json': (json.dumps(manifest, indent=2) + '\n').encode()}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--verify', action='store_true')
    args = parser.parse_args()
    files = construct()
    counts = json.loads(files['manifest.json'])['counts']
    print('R8 schedule:', counts)
    for family, c in counts.items():
        if c['related'] < 20 or min(c['paired'], c['mismatch'], c['cross']) < 10:
            raise ValueError('Insufficient schedule for ' + family)
    for name, raw in files.items():
        save(FIX / name, raw, args.verify)
    print('Verified R8 source bytes and schedule.' if args.verify else 'Built R8 inputs and scorer key.')
