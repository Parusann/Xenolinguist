"""Count answer-aware candidate ceilings after the R8 decision. No predictions are fitted or changed."""
import json
from audit import FIX, OUT, check, read_rows


def inventory(rows):
    def hits(*names):
        return {g['id'] for p, g in rows if any(p[name] == g['answer'] for name in names)}

    copied = hits('first', 'second')
    aligned = hits('alignment', 'alternateAlignment')
    return dict(cases=len(rows), copies=len(copied), alignments=len(aligned), both=len(copied & aligned),
                alignmentOnly=len(aligned - copied), copyOnly=len(copied - aligned), union=len(copied | aligned),
                unavailable=len(rows) - len(copied | aligned))


def main():
    report = json.loads((OUT / 'report.json').read_bytes())
    predictions = read_rows(OUT / 'predictions.jsonl', report['predictions'])
    labels = read_rows(FIX / 'gold.jsonl', report['gold'])
    check('schedule', [r['id'] for r in predictions], [g['id'] for g in labels])
    related = [(r, g) for r, g in zip(predictions, labels) if g['panel'] == 'related']
    groups = {'related': related, 'eligible': [(r, g) for r, g in related if g['secondaryId']]}
    for family in report['families']:
        groups[family] = [(r, g) for r, g in related if g['family'] == family]
    counts = {key: inventory(rows) for key, rows in groups.items()}
    check('available targets', {k: v['union'] for k, v in counts.items()},
          {'related': 30, 'eligible': 26, 'Turkic': 22, 'Tungusic': 8})
    print(json.dumps(counts, indent=2))


if __name__ == '__main__':
    main()
