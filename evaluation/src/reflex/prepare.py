"""Reconstruct the frozen reflex inputs and answer keys from licensed CLDF tables."""
import argparse
from collections import Counter, defaultdict
import csv
import hashlib
import io
import json
from pathlib import Path
import unicodedata
import zipfile

FIXTURE = Path(__file__).resolve().parents[2] / 'fixtures' / 'reflex-v1'
FAMILIES = {'japonic': 'Japonic', 'chapacuran': 'Chapacuran', 'kessler': 'Indo-European'}
OUTGROUPS = {'Athabaskan-Eyak-Tlingit', 'Austronesian'}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def rank(*parts):
    return sha('/'.join(parts).encode())


def bucket(concept):
    return int(rank('r2-v1', concept)[:8], 16) % 10


def read_source(key, lock, fixture=FIXTURE, include=None):
    archive = fixture / 'upstream' / (key + '.zip')
    if sha(archive.read_bytes()) != lock['archiveSha256']:
        raise ValueError('Source archive changed: ' + key)
    with zipfile.ZipFile(archive) as z:
        if sorted(z.namelist()) != sorted(lock['files']):
            raise ValueError('Source inventory changed')
        for name, expected in lock['files'].items():
            raw = z.read(name)
            blob = hashlib.sha1(f'blob {len(raw)}\0'.encode() + raw).hexdigest()
            if sha(raw) != expected['sha256'] or blob != expected['gitBlob']:
                raise ValueError('Source bytes changed: ' + name)

        def table(name):
            with z.open('cldf/' + name + '.csv') as stream:
                return list(csv.DictReader(io.TextIOWrapper(stream, encoding='utf-8-sig', newline='')))
        langs = {r['ID']: r['Family'] for r in table('languages')}
        concepts = {r['ID']: r['Concepticon_ID'] for r in table('parameters')}
        judgments = defaultdict(list)
        for row in table('cognates'):
            judgments[row['Form_ID']].append(row)
        forms = table('forms')
    multiplicity = Counter((row['Language_ID'], concepts[row['Parameter_ID']]) for row in forms)
    by_concept = defaultdict(dict)
    reasons = Counter()
    for r in forms:
        lang, concept = r['Language_ID'], concepts[r['Parameter_ID']]
        judged = judgments[r['ID']]
        tokens = [unicodedata.normalize('NFC', unit) for unit in r['Segments'].split()]
        if not langs[lang] or not concept:
            reason = 'unclassified language or missing concept'
        elif multiplicity[lang, concept] != 1:
            reason = 'multiple forms in language and concept'
        elif len(judged) != 1 or not judged[0]['Cognateset_ID'] or judged[0]['Doubt'] != 'false' or judged[0]['Cognate_Detection_Method'] != 'expert':
            reason = 'absent, multiple or doubtful expert set'
        elif not 1 <= len(tokens) <= 48:
            reason = 'missing or overlong segmentation'
        elif include and not include(r, judged[0], tokens):
            reason = 'outside study-specific form criteria'
        else:
            if r['Loan'] not in ('true', 'false', ''):
                raise ValueError('Unexpected loan annotation')
            by_concept[concept][lang] = {'id': r['ID'], 'units': tokens, 'set': judged[0]['Cognateset_ID'], 'loan': r['Loan']}
            reason = 'eligible'
        reasons[reason] += 1
    return langs, by_concept, dict(reasons)


def build_family(key, phase, lock):
    family = FAMILIES[key]
    languages, table, reasons = read_source(key, lock)
    insiders = sorted(lang for lang in languages if languages[lang] == family)
    outsiders = sorted(lang for lang in languages if key == 'kessler' and languages[lang] in OUTGROUPS)
    fit = {0, 1} if phase == 'development' else {4, 5, 6}
    test = {2, 3} if phase == 'development' else {7, 8, 9}
    pairs, used, queries, gold = {}, set(), [], []
    for donor in insiders + outsiders:
        for target in insiders:
            if donor == target:
                continue
            anchors = []
            for cid, forms in table.items():
                if bucket(cid) not in fit or donor not in forms or target not in forms:
                    continue
                a, b = forms[donor], forms[target]
                if 'true' in (a['loan'], b['loan']) or ((a['set'] == b['set']) != (donor in insiders)):
                    continue
                anchors.append({'id': 'a' + cid, 'source': a['units'], 'target': b['units'],
                                'sourceId': a['id'], 'targetId': b['id']})
            anchors.sort(key=lambda a: rank('anchor', key, donor, target, a['id']))
            if len(anchors) >= 5:
                pairs[donor, target] = {'pairId': key + '/' + donor + '/' + target, 'anchors': anchors[:48]}
    for cid, forms in sorted(table.items()):
        if bucket(cid) not in test:
            continue
        order = sorted(insiders, key=lambda lang: rank('role', key, cid, lang))
        donors, targets = order[:len(order)//2], order[len(order)//2:]
        for panel in (['related', 'unrelated', 'borrowed'] if key == 'kessler' else ['related']):
            eligible = []
            for donor in outsiders if panel == 'unrelated' else donors:
                for target in targets:
                    if (donor, target) not in pairs or donor not in forms or target not in forms:
                        continue
                    a, b = forms[donor], forms[target]
                    if (a['set'] == b['set']) != (panel != 'unrelated') or a['loan'] == 'true' or (b['loan'] == 'true') != (panel == 'borrowed'):
                        continue
                    eligible.append((donor, target))
            seen = set()
            for donor, target in sorted(eligible, key=lambda p: rank('case', key, panel, cid, *p)):
                if target in seen:
                    continue
                seen.add(target)
                a, b, pair = forms[donor], forms[target], pairs[donor, target]
                used.add((donor, target))
                for label in (['related', 'sparse'] if panel == 'related' else [panel]):
                    case_id = rank('item', key, label, cid, donor, target)[:20]
                    queries.append({'id': case_id, 'pairId': pair['pairId'], 'source': a['units'],
                                    'anchorLimit': 2 if label == 'sparse' else 48})
                    gold.append({'id': case_id, 'family': family, 'panel': label, 'concept': cid,
                                 'sourceId': a['id'], 'targetId': b['id'], 'sourceSet': a['set'], 'targetSet': b['set'],
                                 'sourceLoan': a['loan'], 'targetLoan': b['loan'], 'answer': b['units']})
                if len(seen) == 3:
                    break
    return [pairs[k] for k in sorted(used)], queries, gold, reasons


def encode(rows):
    return ''.join(json.dumps(r, ensure_ascii=False, separators=(',', ':')) + '\n' for r in rows).encode('utf-8')


def run(verify):
    lock = json.loads((FIXTURE / 'sources.json').read_bytes())
    manifest = {'version': 'r2-reflex-1', 'sourceRows': {}, 'splits': {}}
    phase_concepts = {}
    for phase, keys in [('development', ['japonic']), ('reserved', ['chapacuran', 'kessler'])]:
        pairs, queries, gold = [], [], []
        for key in keys:
            p, q, g, reasons = build_family(key, phase, lock[key])
            pairs.extend(p)
            queries.extend(q)
            gold.extend(g)
            manifest['sourceRows'][key] = reasons
        anchors = {a['id'][1:] for p in pairs for a in p['anchors']}
        scored = {g['concept'] for g in gold}
        if anchors & scored or len({r['id'] for r in gold}) != len(queries):
            raise ValueError('Overlapping anchors or duplicate cases')
        for family in {g['family'] for g in gold}:
            records = [g for g in gold if g['family'] == family]
            if {g['sourceId'] for g in records} & {g['targetId'] for g in records}:
                raise ValueError('A hidden target record was exposed as a donor')
        phase_concepts[phase] = anchors | scored
        manifest['splits'][phase] = {'cases': len(gold), 'anchorConcepts': len(anchors), 'queryConcepts': len(scored), 'sha256': {}}
        for suffix, rows in [('inputs', pairs + queries), ('gold', gold)]:
            name = phase + '.' + suffix + '.jsonl'
            raw = encode(rows)
            manifest['splits'][phase]['sha256'][suffix] = sha(raw)
            save(FIXTURE / name, raw, verify)
    if phase_concepts['development'] & phase_concepts['reserved']:
        raise ValueError('Lexical concepts cross development and reserve')
    save(FIXTURE / 'manifest.json', (json.dumps(manifest, indent=2) + '\n').encode(), verify)
    print('Verified upstream bytes, split isolation and fixture files.' if verify else 'Built development and reserved fixtures.')


def save(path, raw, verify):
    if verify or path.exists():
        if path.read_bytes() != raw:
            raise ValueError('Fixture differs: ' + str(path))
    else:
        path.write_bytes(raw)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--verify', action='store_true')
    run(parser.parse_args().verify)
