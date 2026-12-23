"""Rebuild the R10 repeated-token development panel and separate scoring key from CLDF."""
import argparse
from collections import defaultdict
import csv
from functools import lru_cache
import io
import json
from pathlib import Path
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'src'))
from transfer.fixture import blocked_concepts, include
from reflex.prepare import encode, rank, read_source, save, sha

FIX = ROOT / 'fixtures/position-v1'
FAMILY = {'alor': 'Timor-Alor-Pantar', 'pama': 'Pama-Nyungan'}
BLOCKED_HASH = 'be226ec611c9e66c4c44a9b363861f2003149849f4f4ad2f69d6cca77864bbaa'


def prior_concepts():
    r8 = json.loads((ROOT / 'fixtures/transfer-v1/manifest.json').read_bytes())
    prior = blocked_concepts().union(r8['calibration'], r8['queries'], r8['decoys'])
    if len(prior) != 349 or sha(encode(sorted(prior))) != BLOCKED_HASH:
        raise ValueError('Prior concept inventory changed')
    return prior


def sources():
    locks = json.loads((FIX / 'sources.json').read_bytes())
    tables, reasons, concepts = {}, {}, set()
    varieties = defaultdict(list)
    for key, family in FAMILY.items():
        _, tables[key], reasons[key] = read_source(key, locks[key], FIX, include)
        with zipfile.ZipFile(FIX / 'upstream' / (key + '.zip')) as z:
            def metadata(name):
                with z.open('cldf/' + name + '.csv') as stream:
                    return list(csv.DictReader(io.TextIOWrapper(stream, encoding='utf-8-sig', newline='')))

            concepts.update(p['Concepticon_ID'] for p in metadata('parameters') if p['Concepticon_ID'])
            for row in metadata('languages'):
                code = row['Glottocode'].strip()
                if code and row['Family'] == family and row['ID'] != 'protoalorpantar':
                    varieties[code].append((key, row['ID']))
    languages = {key: {} for key in FAMILY}
    for code, options in sorted(varieties.items()):
        key, lang = min(options, key=lambda pair: rank('r10-variety', *pair))
        languages[key][lang] = code
    fresh = sorted(concepts - prior_concepts(), key=lambda c: rank('r10-split', c))
    if len(fresh) != 301:
        raise ValueError('Unexpected fresh concept inventory')
    return tables, languages, reasons, fresh


def construct():
    tables, languages, reasons, fresh = sources()
    split = len(fresh) * 3 // 5
    calibration, queries = fresh[:split], fresh[split:]
    inputs, gold = [], {}
    counts = {f: dict(related=0, rotated=0, cross=0) for f in FAMILY.values()}
    visible, hidden, cross_pairs = set(), set(), set()

    def get(key, cid, lang):
        return tables[key].get(cid, {}).get(lang)

    @lru_cache(maxsize=None)
    def shared(key, donor, target_key, target):
        pool = []
        for c in calibration:
            a, b = get(key, c, donor), get(target_key, c, target)
            if a and b and (key != target_key or a['set'] == b['set']):
                pool.append(c)
        return pool

    def anchors(key, cid, donor, target_key, target):
        query = get(key, cid, donor)['units']
        return [c for c in shared(key, donor, target_key, target) if get(key, c, donor)['units'] != query]

    def emit(panel, key, cid, donor, target_key, target, selected, matched=None):
        uid = rank('r10-case', key, cid, donor, target_key, target, panel)[:20]
        query = get(key, cid, donor)
        source_record = key + '/' + query['id']
        visible.add(source_record)
        pairs, provenance = [], []
        targets = selected[1:] + selected[:1] if panel == 'rotated' else selected
        for c, t in zip(selected, targets):
            a, b = get(key, c, donor), get(target_key, t, target)
            aid, bid = key + '/' + a['id'], target_key + '/' + b['id']
            visible.update((aid, bid))
            pairs.append(dict(source=a['units'], target=b['units']))
            provenance.append(dict(sourceConcept=c, targetConcept=t, sourceRecord=aid, targetRecord=bid))
        # Unrelated controls test for unsupported claims. They have no reference answer.
        answer = None if panel == 'cross' else get(key, cid, target)
        target_record = target_key + '/' + answer['id'] if answer else None
        if panel == 'related':
            if target_record in hidden:
                raise ValueError('Duplicate primary target')
            hidden.add(target_record)
        inputs.append(dict(id=uid, source=query['units'], anchors=pairs))
        gold[uid] = dict(id=uid, family=FAMILY[key], concept=cid, panel=panel, matchedId=matched or uid,
                         sourceId=key + '/' + donor, targetId=target_key + '/' + target,
                         sourceRecord=source_record, targetRecord=target_record,
                         answer=answer['units'] if answer else None, calibration=provenance)
        counts[FAMILY[key]][panel] += 1
        return uid

    def controls(key, cid, donor, target, selected, related):
        emit('rotated', key, cid, donor, key, target, selected, related)
        other = next(k for k in FAMILY if k != key)
        pools = {t: anchors(key, cid, donor, other, t) for t in languages[other]
                 if (key, cid, donor, t) not in cross_pairs}
        # Maximize same-concept opportunities, then overlap with the primary calibration.
        outsider = min(pools, default=None, key=lambda t: (
            -len(pools[t]), -len(set(selected).intersection(pools[t])), rank('r10-cross', key, cid, target, donor, t)))
        if outsider is not None and len(pools[outsider]) >= 8:
            cross_pairs.add((key, cid, donor, outsider))
            cross = sorted(pools[outsider], key=lambda c: (c not in selected, rank('r10-control', related, c)))
            emit('cross', key, cid, donor, other, outsider, cross[:len(selected)], related)

    for key in FAMILY:
        for cid in queries:
            forms = tables[key].get(cid, {})
            order = sorted(languages[key], key=lambda lang: rank('r10-role', key, cid, lang))
            mid = len(order) // 2
            donors = [d for d in order[:mid] if d in forms and len(set(forms[d]['units'])) < len(forms[d]['units'])]
            added = 0
            for target in sorted(order[mid:], key=lambda t: rank('r10-target', key, cid, t)):
                if target not in forms:
                    continue
                pools = {d: anchors(key, cid, d, key, target) for d in donors if forms[d]['set'] == forms[target]['set']}
                donor = min(pools, default=None, key=lambda d: (
                    -min(48, len(pools[d])), rank('r10-donor', key, cid, target, d)))
                if donor is None or len(pools[donor]) < 12:
                    continue
                selected = sorted(pools[donor], key=lambda c: rank('r10-anchor', key, cid, target, donor, c))[:48]
                related = emit('related', key, cid, donor, key, target, selected)
                controls(key, cid, donor, target, selected, related)
                added += 1
                if added == 6:
                    break

    if len(gold) != len(inputs) or visible & hidden:
        raise ValueError('Case ID collision or exposure of a hidden answer')
    if any(min(group.values()) < 20 for group in counts.values()):
        raise ValueError('Insufficient related or control cases')
    inputs.sort(key=lambda row: rank('r10-order', row['id']))
    data, labels = encode(inputs), encode([gold[r['id']] for r in inputs])
    manifest = dict(format='r10-position-v1', inputs=sha(data), gold=sha(labels), cases=len(inputs),
                    counts=counts, blockedConcepts=349, blockedHash=BLOCKED_HASH, calibration=calibration,
                    queries=queries, languages=languages, sourceRows=reasons)
    return {'inputs.jsonl': data, 'gold.jsonl': labels, 'manifest.json': (json.dumps(manifest, indent=2) + '\n').encode()}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--verify', action='store_true')
    args = parser.parse_args()
    files = construct()
    for name, raw in files.items():
        save(FIX / name, raw, args.verify)
    print('Verified R10 source bytes and schedule.' if args.verify else 'Built R10 inputs and scorer key.')
    print('R10 schedule:', json.loads(files['manifest.json'])['counts'])
