# R10 results for repeated sounds

Parusan Natheeswaran · December 23, 2026

**Retire this rule.** The neighboring tokens never supplied enough evidence to change a related word. The rule still proposed four changes after the example targets were scrambled and one with unrelated languages. Keep automatic word prediction outside Atlas.

The [protocol](r10-protocol.md) and [implementation](https://github.com/Parusann/Xenolinguist/commit/dd1c8be2e5ca16d36d148d94a593921d8aaac517) were committed before prediction. All [373 predictions](verification/r10-position/predictions.jsonl) were recorded before scoring. An independent Python implementation reproduced the inputs' provenance, each prediction and supporting example, all counts and the [decision](verification/r10-position/report.json). This development set is now closed to tuning.

## Whole words

| Donor family | Related words | Copy exact | R2 exact | R2 abstentions | Context exact | Words changed by context |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Timor-Alor-Pantar | 35 | 1 | 2 | 3 | 1 | 0 |
| Pama-Nyungan | 91 | 56 | 57 | 1 | 56 | 0 |
| Combined | 126 | 57 | 59 | 4 | 57 | 0 |

R2 alignment gained three words and lost one correct copy. Its 168 edits cover only 122 answers. Copy and context each required 182 edits across 126 answers. The family differences are large. Fifty-six of the 57 exact copies came from Pama-Nyungan. The study favors related forms with many paired examples and covers only 44 distinct concepts.

**All five conditions failed.** Context added no correct words and fell short of the 13 changed words needed for 10% coverage. With zero changes on related words, precision and the fraction of changes supported by alignments are undefined. Both tests require observations. Scrambled controls exceeded the maximum of one unsupported change. Cross-family controls met that limit.

| Unsupported changes | Cases | Copy | R2 alignment | Context |
| --- | ---: | ---: | ---: | ---: |
| Rotated calibration targets | 126 | 0 | 28 | 4 |
| Cross-family examples | 121 | 0 | 28 | 1 |

A control error means a change made on invalid comparison evidence. Controls have no exact-word score. Five primary donors lacked sufficient calibration overlap for a cross-family control.

## Positions

| Emitted positions | All optimal alignments support | Some support | None support |
| --- | ---: | ---: | ---: |
| Repeated tokens under copying or context | 280 | 19 | 58 |
| Repeated tokens under R2 | 268 | 24 | 56 |
| All R2 changes, including deletions | 7 | 8 | 22 |

The R2 totals exclude four abstentions. Twenty-four related words had a repeated token whose two positions had disjoint sets of possible outputs, including deletion. A single substitution applied to both positions could never agree with both sets. These alignments describe transcription differences. They cannot establish historical sound changes.

## Why no gain was possible here

This [diagnostic](../evaluation/src/position/inventory.py) used the answers **after** scoring. It explains the failure without selecting another rule. Starting with the 69 missed copies, count each word at its first applicable row.

| Requirement | Words |
| --- | ---: |
| Change word length | 38 |
| Change at least one token that occurs only once | 26 |
| Give at least one changed repeated token the same output everywhere | 2 |
| Can be written using only contrasting substitutions of repeated tokens | 3 |

Even perfect knowledge of which contrasts to make could add at most three exact words under these structural limits. The three cases below require four changed positions. **None** of those four substitutions occurred in even one uniquely aligned example with a matching immediate neighbor or word edge.

| Donor and target | Donor tokens | Attested tokens | Case |
| --- | --- | --- | --- |
| Kui → Klon | `k a b a k` | `k ə b ɑ k` | `825bc936e8e251944dae` |
| Abui → Kamang | `a w a i` | `a w o i` | `323821918d00b8c81eb0` |
| Kaera → Blagar | `u u b` | `w u b` | `dff94f0547192f4209da` |

Across the 24 divergent words, 12 had a compatible non-deletion example for at least one occurrence, counting unchanged tokens. Only one had an example of a compatible substitution. None had compatible non-deletion examples for both members of a divergent pair, even before checking vote totals or conflicts.

The next research step is to measure how often **observed** paired forms support or contradict a proposed correspondence before attempting further predictions. Start with an inspectable record of examples and ambiguous alignments. A new word-prediction test needs independent data with enough opportunities to pass its word and coverage thresholds.

## Offline replay

Use the repository's installed Node dependencies and Python 3 with its standard library. Run from the checkout root.

~~~sh
python evaluation/src/position/schedule.py --verify
npm run evaluate:position
python evaluation/src/position/audit.py
python evaluation/src/position/inventory.py
~~~

The replay verifies the negative decision. It fails on a discrepancy. The [input schedule](../evaluation/fixtures/position-v1/inputs.jsonl), [scoring key](../evaluation/fixtures/position-v1/gold.jsonl) and [source notice](../evaluation/fixtures/position-v1/NOTICE.md) preserve the ordered evidence, source record IDs, attribution and licensing. The retained predictions use zero-based indices into the corresponding calibration list.
