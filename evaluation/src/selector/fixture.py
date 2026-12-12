"""Build fresh reserve inputs and a separate scorer key. No predictor is called here."""
import argparse
from functools import lru_cache
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'src' / 'reflex'))
from prepare import read_source, rank, encode, save, sha

FIX = ROOT / 'fixtures' / 'selector-v1'
R2 = ROOT / 'fixtures' / 'reflex-v1'
FAMILY = {'burmish': 'Sino-Tibetan', 'tupian': 'Tupian'}


def whole_form(row, judgment, tokens):
    morphs = row.get('PartialCognates', row['Cognacy']).split()
    return (len(morphs) == 1 and len(tokens) <= 24 and judgment['Cognateset_ID'] not in ('0', '?', '-') and
            not set(tokens) & {'+', '_', '?'} and row['Loan'] != 'true')


def construct():
    prior = set()
    for split in ('development', 'reserved'):
        for line in (R2 / (split + '.inputs.jsonl')).read_bytes().splitlines():
            prior.update(a['id'][1:] for a in json.loads(line).get('anchors', []))
        prior.update(json.loads(line)['concept'] for line in (R2 / (split + '.gold.jsonl')).read_bytes().splitlines())
    tables, langs, exclusions = {}, {}, {}
    lock = json.loads((FIX / 'sources.json').read_bytes())
    for key, family in FAMILY.items():
        all_langs, table, exclusions[key] = read_source(key, lock[key], FIX, whole_form)
        tables[key] = table
        members = [l for l, f in all_langs.items() if f == family]
        langs[key] = sorted(members, key=lambda l: (-sum(l in table.get(c, {}) for c in prior), rank('r3-lang', key, l)))[:12]

    @lru_cache(None)
    def context(sk, sl, tk, tl):
        rows = []
        for c in sorted(prior, key=lambda x: rank('r3-anchor', sk, sl, tk, tl, x)):
            a = tables[sk].get(c, {}).get(sl)
            b = tables[tk].get(c, {}).get(tl)
            if a and b and (sk != tk or a['set'] == b['set']):
                rows.append({'id': 'a' + c, 'source': a['units'], 'target': b['units'],
                             'sourceId': a['id'], 'targetId': b['id']})
            if len(rows) == 12:
                break
        return rows

    pairs, queries, gold = {}, [], []
    for tk in FAMILY:
        other = next(k for k in FAMILY if k != tk)
        for panel, sk, limit in [('related', tk, 24), ('unrelated', other, 12)]:
            added = 0
            for c in sorted(set(tables[tk]) - prior, key=lambda cid: rank('r3-concept', tk, panel, cid)):
                def roles(k):
                    order = sorted(langs[k], key=lambda l: rank('r3-role', k, c, l))
                    return order[:len(order)//2], order[len(order)//2:]
                donors, targets = roles(sk)[0], roles(tk)[1]
                possible = []
                for sl in donors:
                    for tl in targets:
                        a = tables[sk].get(c, {}).get(sl)
                        b = tables[tk][c].get(tl)
                        if a and b and (sk != tk or a['set'] == b['set']) and len(context(sk, sl, tk, tl)) >= 5:
                            possible.append((sl, tl))
                if not possible:
                    continue
                sl, tl = min(possible, key=lambda p: rank('r3-pair', sk, tk, c, *p))
                a, b = tables[sk][c][sl], tables[tk][c][tl]
                pair = '/'.join((sk, sl, tk, tl))
                pairs[pair] = {'pairId': pair, 'anchors': context(sk, sl, tk, tl)}
                uid = rank('r3-case', panel, pair, c)[:20]
                queries.append({'id': uid, 'pairId': pair, 'source': a['units']})
                gold.append({'id': uid, 'panel': panel, 'family': tk, 'concept': c, 'sourceId': sk + '/' + a['id'],
                             'targetId': tk + '/' + b['id'], 'sourceSet': a['set'], 'targetSet': b['set'], 'answer': b['units']})
                added += 1
                if added == limit:
                    break
    queries.sort(key=lambda r: rank('r3-order', r['id']))
    keys = {r['id']: r for r in gold}
    assert len(keys) == len(queries) and not ({r['concept'] for r in gold} & prior)
    assert not {r['targetId'] for r in gold} & {r['sourceId'] for r in gold}
    for tk in FAMILY:
        for panel in ('related', 'unrelated'):
            assert sum(r['family'] == tk and r['panel'] == panel for r in gold) >= 4
    inputs = encode([pairs[k] for k in sorted(pairs)] + queries)
    key_bytes = encode([keys[q['id']] for q in queries])
    manifest = {'format': 'r3-reserve-v1', 'inputs': sha(inputs), 'gold': sha(key_bytes), 'sourceRows': exclusions,
                'r2BlockedConcepts': len(prior), 'r2BlockedHash': sha(encode(sorted(prior))),
                'freshConcepts': len({r['concept'] for r in gold}), 'cases': len(queries), 'languages': langs}
    return {'reserved.inputs.jsonl': inputs, 'reserved.gold.jsonl': key_bytes,
            'manifest.json': (json.dumps(manifest, indent=2) + '\n').encode()}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--verify', action='store_true')
    args = parser.parse_args()
    for name, raw in construct().items():
        save(FIX / name, raw, args.verify)
    print('Verified fresh concepts, original CLDF bytes and reserve roles.')
