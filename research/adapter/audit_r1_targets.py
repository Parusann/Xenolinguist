"""Measure token supervision on the frozen lexical training fixture, without loading weights."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path

from transformers import AutoTokenizer

from cpu_pilot import MODEL_REVISION, TRAINING_HASH, token_pair, training_examples


def audit(training_dir):
    fixture_dir = training_dir / 'lexical-supervision-1'
    model_dir = training_dir / 'base' / MODEL_REVISION
    examples = training_examples(fixture_dir)
    lock = json.loads(Path(__file__).with_name('base-lock.json').read_text(encoding='utf-8-sig'))
    for entry in lock['files']:
        if entry['rfilename'] not in {'config.json', 'tokenizer.json', 'tokenizer_config.json', 'merges.txt', 'vocab.json'}:
            continue
        raw = (model_dir / entry['rfilename']).read_bytes()
        actual = hashlib.sha256(raw).hexdigest() if entry['lfs'] else hashlib.sha1(
            f'blob {len(raw)}\0'.encode() + raw).hexdigest()
        expected = entry['lfs']['sha256'] if entry['lfs'] else entry['blobId']
        if lock['sha'] != MODEL_REVISION or actual != expected or len(raw) != entry['size']:
            raise ValueError('Tokenizer files differ from the pinned revision')
    tokenizer = AutoTokenizer.from_pretrained(model_dir, local_files_only=True, trust_remote_code=False)
    manifest = json.loads((fixture_dir / 'manifest.json').read_text(encoding='utf8'))
    if manifest['split'] != 'train' or manifest['sha256'] != TRAINING_HASH:
        raise ValueError('Unexpected training provenance')
    targets, tokens, fractions = Counter(), Counter(), Counter()
    rows = []
    for messages in examples:
        episode = json.loads(messages[-2]['content'])
        content = messages[-1]['content']
        predictions = json.loads(content)['response']['predictions']
        position = 0
        spans = []
        for prediction in predictions:
            kind = 'identified' if prediction['kind'] == 'answer' else prediction['reason']
            fragment = json.dumps(prediction, ensure_ascii=False, separators=(',', ':'))
            start = content.index(fragment, position)
            position = start + len(fragment)
            targets[kind] += 1
            spans.append((start, position, kind))
        encoded = tokenizer(content, add_special_tokens=False, return_offsets_mapping=True)
        _, trained_target_ids, prefix_length = token_pair(tokenizer, messages)
        if encoded.input_ids + [tokenizer.eos_token_id] != trained_target_ids.tolist():
            raise ValueError('Audit differs from training tokenization')
        row_tokens = Counter({'envelope_boundary_or_eos': 1})
        for left, right in encoded.offset_mapping:
            kind = next((k for a, b, k in spans if a <= left < right <= b), 'envelope_boundary_or_eos')
            row_tokens[kind] += 1
        length = sum(row_tokens.values())
        tokens.update(row_tokens)
        fractions.update({k: n / length for k, n in row_tokens.items()})
        rows.append({'episode': episode['id'], 'maskedPromptTokens': prefix_length,
                     'supervisedTokens': length, 'tokensBySpan': dict(row_tokens)})
    return {'format': 'r1-loss-audit-v1', 'fixtureSha256': TRAINING_HASH,
            'tokenizerSha256': hashlib.sha256((model_dir / 'tokenizer.json').read_bytes()).hexdigest(),
            'episodes': len(rows), 'targets': dict(targets), 'supervisedTokens': dict(tokens),
            'meanWithinUpdateTokenFraction': {k: v / len(rows) for k, v in fractions.items()},
            'maskedPromptTokens': sum(r['maskedPromptTokens'] for r in rows), 'rows': rows}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('training_dir', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    report = audit(args.training_dir)
    with args.output.open('x', encoding='utf8', newline='\n') as f:
        f.write(json.dumps(report, indent=2) + '\n')
