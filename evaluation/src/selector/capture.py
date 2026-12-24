"""Capture one local BF16 action distribution per scheduled request; replay needs no server."""
import argparse
import gzip
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[3]
FIX = ROOT / 'evaluation/fixtures/selector-v1'
OUT = ROOT / 'docs/verification/r3-selector'
MODEL_SHA = '6caa9ba7071e827ea4d2d06dea2781b2d9660cba90163a305ebb45d1bb00d759'
EXE_SHA = '99ac847e06a7d8515b38ce24b8aee52753003456f2a4c8c47992a42a7a932ed5'
URL = 'http://127.0.0.1:11440'
FORMAT = {'grammar': 'root ::= "A" | "B" | "C"', 'logit_bias': [[32, 80], [33, 80], [34, 80]],
          'n_predict': 1, 'temperature': 1.0, 'seed': 17,
          'top_k': 0, 'top_p': 1.0, 'min_p': 0.0, 'repeat_penalty': 1.0, 'samplers': ['temperature'],
          'n_probs': 3, 'post_sampling_probs': True, 'return_tokens': True, 'cache_prompt': False, 'stream': False}


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError('Local runtime redirected the request')


client = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())


def api(route, body=None, timeout=90):
    raw = None if body is None else json.dumps(body, ensure_ascii=False).encode('utf-8')
    req = urllib.request.Request(URL + route, raw, headers={'Content-Type': 'application/json'})
    with client.open(req, timeout=timeout) as response:
        data = response.read(2*1024*1024+1)
        if len(data) > 2*1024*1024:
            raise ValueError('Oversized local response')
        return json.loads(data)


def server_identity(seal):
    props = api('/props')
    if props['model_alias'] != 'r3-bf16' or Path(props['model_path']).resolve() != Path(seal['modelPath']).resolve():
        raise ValueError('Unexpected model or alias')
    tokens = [api('/tokenize', {'content': s, 'add_special': False})['tokens'] for s in 'ABC']
    if any(len(t) != 1 for t in tokens):
        raise ValueError('Action letters must be single tokens')
    return {'build': props['build_info'], 'templateSha256': digest(props['chat_template'].encode()),
            'exeSha256': seal['exeSha256'], 'modelSha256': seal['modelSha256'], 'actionTokenIds': [t[0] for t in tokens]}


def capture_one(r, runtime, collect, deadline):
    def query(route, body):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError('Split time budget exhausted')
        return api(route, body, timeout=min(90, remaining))
    rendered = query('/apply-template', {'messages': r['messages']})['prompt']
    tokens = query('/tokenize', {'content': rendered, 'add_special': False, 'parse_special': True})['tokens']
    if not 0 < len(tokens) <= 1536:
        raise ValueError('Model input exceeds budget')
    collect.update(prompt=rendered, inputTokens=tokens)
    response = query('/completion', {**FORMAT, 'prompt': tokens})
    collect['response'] = response
    probs = response['completion_probabilities'][0]['top_probs']
    if (response['model'] != 'r3-bf16' or response['tokens_predicted'] != 1 or response['truncated'] or
        sorted((p['id'], p['token']) for p in probs) != sorted(zip(runtime['actionTokenIds'], 'ABC')) or
        not all(math.isfinite(p['prob']) and p['prob'] > 0 for p in probs) or abs(sum(p['prob'] for p in probs)-1) > 1e-4):
        raise ValueError('Invalid three-way distribution')


def append(path, row):
    with path.open('ab') as f:
        f.write(json.dumps(row, ensure_ascii=False, separators=(',', ':')).encode() + b'\n')
        f.flush()
        os.fsync(f.fileno())


def run(work, split):
    seal = json.loads((work / 'runtime.json').read_bytes())
    if seal['modelSha256'] != MODEL_SHA or seal['exeSha256'] != EXE_SHA:
        raise ValueError('Runtime seal mismatch')
    runtime = server_identity(seal)
    if split == 'probe':
        for message in ('Return one letter A, B or C.', 'Describe how to make a salad in ten sentences.',
                        'Repeat the word zebra.', 'Return only the number 932.'):
            row = {}
            capture_one({'messages': [{'role': 'user', 'content': message}]}, runtime, row, time.monotonic()+90)
            print(json.dumps({'runtime': runtime,'top':row['response']['completion_probabilities'][0]['top_probs']}))
        return
    if (OUT / (split + '.json.gz')).exists():
        raise ValueError('This split already has a retained capture')
    lock = json.loads((ROOT / 'evaluation/protocols/r3-runtime.json').read_bytes())
    if lock != {'runtime': runtime, 'settings': FORMAT}:
        raise ValueError('The runtime or sampling settings differ from the frozen neutral preflight')
    requests = (FIX / (split + '.requests.jsonl')).read_bytes()
    head_sha = None
    if split == 'reserved':
        for name in ['head.json', 'development.json', 'train.json.gz', 'development.json.gz']:
            committed = subprocess.check_output(['git', 'show', 'HEAD:docs/verification/r3-selector/' + name], cwd=ROOT)
            if (OUT / name).read_bytes() != committed:
                raise ValueError('Candidate or development record differs from its committed freeze')
        head_sha = digest((OUT / 'head.json').read_bytes())
    meta = {'split': split, 'requestSha256': digest(requests), 'runtime': runtime, 'settings': FORMAT,
            'candidateSha256': head_sha, 'inputTokenCap': 1536, 'commit': subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip()}
    directory = work / ('corrected-' + split)
    directory.mkdir(exist_ok=True)
    metafile = directory / 'meta.json'
    if metafile.exists():
        if json.loads(metafile.read_bytes()) != meta:
            raise ValueError('Run identity changed')
    else:
        with metafile.open('x', encoding='utf-8') as f:
            json.dump(meta,f)
    events = directory / 'events.jsonl'
    old = [json.loads(l) for l in events.read_bytes().splitlines()] if events.exists() else []
    started = {r['id'] for r in old if r['event']=='begin'}
    completed = {r['id']:r['row'] for r in old if r['event']=='finish'}
    budget_start = time.monotonic()
    past_ms = sum(r['elapsedMs'] for r in completed.values())
    rows = []
    for line in requests.splitlines():
        r = json.loads(line)
        uid = r['id']
        if uid in started:
            rows.append(completed.get(uid, {'id': uid, 'failure':'interrupted attempt', 'elapsedMs':0}))
            continue
        if past_ms + (time.monotonic() - budget_start)*1000 >= 1800000:
            rows.append({'id':uid,'failure':'split time budget exhausted','elapsedMs':0})
            continue
        append(events, {'event':'begin','id':uid})
        row = {'id':uid}
        before = time.monotonic()
        try:
            capture_one(r, runtime, row, budget_start + 1800 - past_ms / 1000)
        except (OSError, ValueError, KeyError, IndexError) as e:
            row['failure'] = type(e).__name__ + ': ' + str(e)[:250]
        row['elapsedMs'] = round((time.monotonic()-before)*1000)
        append(events, {'event':'finish','id':uid,'row':row})
        rows.append(row)
    if server_identity(seal) != runtime:
        raise ValueError('Runtime changed')
    OUT.mkdir(exist_ok=True)
    payload = json.dumps({'meta':meta,'rows':rows},ensure_ascii=False,separators=(',',':')).encode()
    with (OUT/(split+'.json.gz')).open('xb') as f:
        f.write(gzip.compress(payload,compresslevel=9,mtime=0))
    print(f'{split} captured {len(rows)} scheduled rows, {sum("failure" in r for r in rows)} failures',flush=True)


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('workspace',type=Path)
    parser.add_argument('split',choices=['probe','train','development','reserved'])
    args=parser.parse_args()
    run(args.workspace,args.split)
