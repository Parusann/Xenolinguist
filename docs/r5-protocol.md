# R5 protocol for choosing one more observation

Parusan Natheeswaran · December 19, 2026

Can a fixed rule choose a third paired word that improves R2 alignment predictions at the same cost as one random choice? This is an offline development experiment. There is no fitting, access to a new holdout, change to Atlas, or purchase of compute.

## Schedule and masking

- Use the 127 full-schedule Japonic queries in the [R2 development inputs](../evaluation/fixtures/reflex-v1/development.inputs.jsonl), once each. Ignore the duplicate sparse schedule. The queries share 64 directed pairs and 44 concepts, so the counts are descriptive.
- Use the last eight existing [R3 development requests](../evaluation/fixtures/selector-v1/development.requests.jsonl) as historical cross-family controls. They came from R2 Kessler cases. Extract only the query and paired forms. Discard the R3 choices, features and validation results. R5 never opens the original reserve.
- Pin all four development files by SHA-256 in the [runner](../evaluation/src/reflex/run-observation.ts). Retain existing order, token boundaries and normalization. Start with the first two paired words. Mask the targets of the remaining 8–21 offers per related query or 10 offers per control. Each offer costs one observation. Reset the learner between cases.
- Use only donor forms to rank offers. Neither policy sees targets, panel, language names, concept identities, another case or previous outcomes. The opaque case ID only seeds the random order. Open answer files after making all predictions.

## Fixed comparison

1. For each distinct query token shared with a candidate donor, score 6 points if neither known donor contains it, 3 if one does, or 2 if both do. Count each token once. Add the points and select the highest score.
2. Break ties by the smallest SHA-256 hex digest of the UTF-8 string `r5-random-v1/<caseId>/<index>`, using the decimal zero-based offer index. The random control always takes the smallest digest regardless of score. The two choices coincide on a complete tie.
3. Compare the [R2 alignment prediction](../evaluation/src/reflex/predict.ts) from the first two pairs with the prediction from those same pairs plus the chosen pair. Use a fresh call per choice, with the original 48-token, 250,000-cell and five-second limits per call. Also score direct donor copying.
4. Once both choices are fixed, evaluate every other possible third pair independently. Keep one record per case with both indices, donor forms, scores, original prediction and all single-reveal predictions in offer order. A token array denotes a prediction, `null` an abstention and `"failure"` a computation failure. No diagnostic can change either choice.

## Measures and decision

On related cases, score exact token sequences. Count correct forms that differ from the donor separately. A gain recovers a baseline miss, a loss drops a baseline hit, including by abstaining. Count wrong emissions separately from abstentions. Count every emission on unrelated controls as unsupported, even if it happens to match. Keep all scheduled cases in the denominator.

The uniform random expectation sums the fraction of exact choices **within each case**, rounded to six decimals after summing. Count baseline misses with at least one useful choice and those with none. For baseline hits, count any risk of loss and unavoidable losses separately. The upper bound with a mandatory third observation is baseline hits plus opportunities minus unavoidable losses. It uses answers after the fact and is unavailable to the selection rule.

Repeat the comparison after excluding the two related queries with an offered donor identical to the query under another concept. Require every condition below to pursue this rule further.

- On both 127 and 125 cases the active exact count must exceed two-pair alignment, copying, the seeded random choice and the uniform random expectation.
- On both panels active wrong emissions must be no higher than either two-pair alignment or the seeded random choice.
- Active unsupported emissions must be no higher than either comparator on the eight controls.
- Every baseline and every single-reveal prediction must complete within budget.

Failure retires this rule. Passing would justify further development only. A new evaluation with independent families and concepts and explicit safety thresholds is required before a general performance claim. The controls are too few to establish safety.

## Reproduction

Use Node 24 with the repository dependencies and Python 3. The initial recording command `npx tsx evaluation/src/reflex/run-observation.ts record` creates new files only. To compare an existing recording byte for byte and independently reconstruct the experiment, run these commands from the repository root.

```sh
npx tsx evaluation/src/reflex/run-observation.ts verify
python evaluation/src/reflex/audit_observation.py
```

The [independent audit](../evaluation/src/reflex/audit_observation.py) rebuilds the edit alignments, votes, choices, predictions and totals using the Python standard library. The derived examples retain the [Hattori and Kessler credits and CC BY 4.0 license](../evaluation/fixtures/reflex-v1/NOTICE.md). [R3 development provenance](../evaluation/fixtures/selector-v1/NOTICE.md)
