# Predicting attested word forms from a supplied relative

Parusan Natheeswaran · December 9, 2026

**The alignment method recovered three held-out Chapacuran forms that differed from the donor word. Across all 126 related-language cases it got 12 exact, while copying the donor got 14.** Alignment gained three forms and lost five that copying would have recovered. Xenolinguist's conservative correspondence component abstained on every related case. [Frozen protocol](../evaluation/protocols/r2-reflex.md) · [Held-out scores and examples](verification/r2-reflex/reserved.json)

## What was predicted

Each query contains a segmented donor word and up to 48 examples of how other words correspond between the same two languages. The method predicts the hidden sequence in the target language. External researchers supplied the transcriptions and the cognate judgments. The shared-task literature motivated this question. This study uses its own cases, splits and four deterministic methods. [SIGTYP task paper](https://aclanthology.org/2022.sigtyp-1.7/) · [Wordlist credits and licenses](../evaluation/fixtures/reflex-v1/NOTICE.md)

Japonic supplied the development family. Chapacuran and Indo-European supplied the held-out related queries. Calibration and query concepts occupy disjoint partitions. Development and reserve also have disjoint Concepticon IDs and families. Each held-out family supplies its own calibration examples. The predictor receives an individual query and its selected anchors without the panel label, answer, family or other queries. The study scored every scheduled case. [Fixture manifest](../evaluation/fixtures/reflex-v1/manifest.json) · [Source lock](../evaluation/fixtures/reflex-v1/sources.json)

## Held-out results

Coverage is the share of scheduled cases receiving a prediction. Precision is the share of predictions that exactly match the attested sequence. Repeated concepts and languages make these descriptive counts. Segment edit distance is the number of insertions, deletions and substitutions between the predicted and attested sequences; the machine-readable results give its mean among emissions. [All denominators and distance sums](verification/r2-reflex/reserved.json)

| Method on the 126 related cases | Emitted | Exact | Incorrect | Coverage | Precision |
| --- | ---: | ---: | ---: | ---: | ---: |
| Copy the donor | 126 | 14 | 112 | 100% | 11.1% |
| Look up the donor in calibration examples | 0 | 0 | 0 | 0% | Undefined |
| Use the most frequent aligned correspondence | 92 | 12 | 80 | 73.0% | 13.0% |
| Use the Atlas conservative correspondence component | 0 | 0 | 0 | 0% | Undefined |

| Family | Cases | Copy exact | Alignment emitted | Alignment exact | Incorrect emissions | Exact changed forms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Chapacuran | 76 | 13 | 72 | 12 | 60 | 3 |
| Indo-European | 50 | 1 | 20 | 0 | 20 | 0 |

In the Chapacuran data, the method mapped Wanyam `k a r a t i ʃ i ʔ` to the attested Urupá `k a r a t i s i` for *breast*. Its other two correct changes were the Moré–Jarú case for *walk* and the Oro Win–Tapakura case for *mouth*. An Indo-European failure illustrates the limit of position-independent rules. From German `l a ŋ` for *long*, the method proposed `n ɑ̃`. Kessler records French `l ɔ̃ g`. The archived predictions preserve every emitted, incorrect and abstained case, including the reason for each abstention. [Predictions](verification/r2-reflex/reserved.predictions.jsonl.gz) · [Scorer key with source IDs](../evaluation/fixtures/reflex-v1/reserved.gold.jsonl)

Full-condition pairs had 7–36 calibration concepts for the Chapacuran queries and 5–40 for Indo-European. On all 126, the existing conservative component rejected the collective fit of the anchors. Its rule requires every anchor alignment to be unique and ungapped with no conflicting source-to-target correspondence. The benchmark exercised this component directly. The end-to-end Atlas product also has coverage and leave-one-out gates. [Correspondence component](../engine/src/comparison/correspondences.ts) · [Atlas product method](atlas-comparison.md)

## Controls

| Held-out panel | Cases | Alignment emitted | Exact | Incorrect | Interpretation |
| --- | ---: | ---: | ---: | ---: | --- |
| Related, only two anchors | 126 | 117 | 8 | 109 | None of the eight exact predictions differed from the donor. |
| Unrelated languages | 151 | 51 | 0 | 51 | Every emission lacked support from a shared annotated cognate set. |
| Documented target loans | 4 | 2 | 0 | 2 | Four cases cannot establish borrowing-detection performance. |

The unrelated controls pair Hawaiian or Navajo donors with Indo-European targets for the same meaning and a different expert cognate set. The algorithm receives calibration pairs in the same format as for genuine relatives. Copying emitted on all 151, lookup emitted twice, and the conservative component abstained throughout. A system that produces a plausible form from such a pair still needs independent evidence of relationship.

The loan panel uses Kessler's affirmative target loan flags and a non-flagged, same-set donor. Cognacy alone does not settle inheritance or borrowing direction. The other two wordlists leave their loan field empty. Those records carry unknown loan status. All four methods, including the zero-emission cases, are recorded for each panel. [Control results](verification/r2-reflex/reserved.json)

## Development, resources and decision

On the 127 related Japonic development cases, alignment emitted 113 forms and recovered 26, compared with 25 exact for copying. Restricting the same cases to two anchors gave 23 exact alignment predictions. No threshold or method was changed after development scoring. The data freeze is `2e82cd6` and the predictor/scorer freeze is `39dc8c4`. [Development results](verification/r2-reflex/development.json)

The recorded prediction processes took 18.3 ms for 254 development cases and 31.8 ms for 407 reserve cases on a Ryzen 9 7900. Peak process RSS was 78.1 MiB and 61.9 MiB, respectively. Timing covers input loading and prediction after module startup. The first reserved run used 297,285 alignment cells in total, with a maximum of 1,642 on one case. All four methods returned a decision on all 661 scheduled cases. None exceeded the per-case budget. [Measured resources](verification/r2-reflex/resources.json)

R2 supplies independent evidence of three exact changes across three held-out concepts. The aggregate results favor donor copying on exact forms per scheduled case. The current evidence supports retaining the application's existing proposal policy. For R3, a candidate would need to distinguish supported transformations from coincidental matches, beat copying on fresh concepts and preserve abstention on unrelated controls. The R2 reserve is now available for replay and error analysis. [Protocol and acceptance criteria](../evaluation/protocols/r2-reflex.md)

## Reproduce

From a checkout with the locked project dependencies installed, run both commands. The first regenerates inputs and keys from the archived, licensed source tables and checks their bytes. The second regenerates every prediction offline and compares it and every reported group to the retained results.

~~~sh
python evaluation/src/reflex/prepare.py --verify
npm run evaluate:reflex
~~~

For separate prediction and scoring, run the following in a prepared research shell. Both commands write new files and reject an existing output file.

~~~powershell
. ./scripts/research-env.ps1
$prefix = Join-Path $env:XENO_RESEARCH_RESULTS ('r2-replay-' + [guid]::NewGuid().ToString('N'))
& $ResearchWorkspace.Node node_modules/tsx/dist/cli.mjs evaluation/src/reflex/predict.ts reserved "$prefix.jsonl.gz"
& $ResearchWorkspace.Node node_modules/tsx/dist/cli.mjs evaluation/src/reflex/score.ts reserved "$prefix.jsonl.gz" "$prefix.json"
~~~
