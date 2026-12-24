# Atlas comparison baseline

Atlas compares uploaded, glossed evidence with a small licensed reference collection. The first method is deterministic and runs on the CPU. It uses no paid API or model inference. The research adapter did not pass its improvement gates, as documented in the [model card](decipherment-model-card.md).

## Evidence and computation

1. Resolve meaning labels against documented glosses, source concept IDs and Concepticon IDs. Ambiguous aliases remain unmapped. Plain-text samples without meanings remain useful stored evidence but cannot support this lexical comparison.
2. Select up to 50 reference languages by anchored-concept overlap. Compare up to 64 shared concepts and two variants per concept. Retain coverage separately from scores.
3. Compute unit-cost edit alignments over Unicode grapheme clusters. Supplied space-separated transcriptions use a separate segment alignment. Transcription is never inferred from spelling. Count tied optimal paths explicitly.
4. Learn a conservative position-independent reference-to-query symbol mapping from unique, ungapped alignments. A rule needs three distinct concepts and three distinct aligned word types. Counterexamples remain visible. This is a conditional correspondence hypothesis, not proof of a historical sound law.
5. Rank by the fraction of anchored query concepts fully explained by supported rules, then overlap and edit similarity. Retain orthographic, phonetic and observed grammatical components separately. Unverified grammar is excluded. No combined ancestry percentage is calculated.
6. Compare with up to eight cyclic shifts of concept labels. These deterministic controls expose accidental matching. They are not independent samples or calibrated significance tests.
7. Remove each target concept before learning prediction rules. Show emitted/correct counts and prediction coverage. Missing-form proposals require at least five emitted leave-one-concept-out predictions, at least 90% precision, consistent anchors and a unique covered prediction across retained reference variants. Every output stays a proposed hypothesis.

Each job allows 10 million alignment cells, 96 units per form and 60 seconds. Reports distinguish complete, insufficient and partial work. Long or unmapped entries are counted. A complete computation can still contain insufficient linguistic evidence. Adding a gloss does not establish that two words are cognates.

## Reviewing evidence excluded from rule fitting

The [R12 inspector](../cloud/web/src/Correspondences.tsx) derives a read-only view from the selected candidate in an existing `atlas-comparison-1` report. It joins each citation by both record IDs. It uses the chosen segment or spelling representation throughout. Removing gaps separately on each side of the saved alignment recovers the reference and query sequences without splitting a multicharacter segment. Missing transcriptions, unmatched citations and pairs above the review limits are disclosed.

The [evidence index](../engine/src/comparison/review.ts) keeps repeated positions separate. Unique paths give a single output directly, including deletion. For ties, the [optimal-path calculation](../engine/src/comparison/optimal-outputs.ts) walks all reachable minimum-cost edges using a suffix-distance table. Every substitution or deletion contributes an output at its source position. Insertions consume no source position. A path tie elsewhere in the word does not necessarily make the selected output ambiguous.

The browser performs this work on opening the section. A selected candidate has at most 64 pairs of at most 96 units per side. The maximum extra work is 602,176 alignment cells, one table per tied pair. All rules and conflicts share the same index. The inspector pages examples five positions at a time and shows the total. The original worker budget, ranking, audit, proposals and saved JSON remain unchanged. No new endpoint, data transfer or storage migration is required.

The [R11 regression](../evaluation/src/position/evidence-review.test.ts) uses only calibration pairs from the [licensed R10 fixtures](../evaluation/fixtures/position-v1/NOTICE.md). Selecting one primary list per ordered language pair gives 73 directions across 53 related pairs. Of 1,240 word pairs, 862 qualified, 155 had a unique alignment with a gap and 223 had tied alignments. The two nonidentity rules cover the same four Kariyarra and Ngarluma word pairs in reverse directions. Both have an excluded counterexample. In “ankle” no best alignment maps Kariyarra `ʈ` to Ngarluma `ɖ`. In the reverse direction, “again” maps `ɖ` to itself in a word with a gap elsewhere. Omitted examples also contradict 88 of 393 identity mappings. These are descriptive checks on reused evidence. They establish neither historical direction nor predictive accuracy.

## Recorded development study

[Raw cases and two inspectable examples](verification/l5-comparison-study.json) retain 32 seeds at each evidence size, source digests, runtime and every failure or abstention. Five-unit words have equal lengths and use disjoint scripts, so character overlap and word length cannot reveal the regular-substitution candidate. The unrelated control has random forms. An additional control borrows one exact query form.

| Anchors | Cases | Missing-form proposals | Correct | Held-out emissions | Correct | p95 computation |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 32 | 0 | 0 | 0 | 0 | 1.13 ms |
| 6 | 32 | 46 | 46 | 85 | 85 | 1.01 ms |
| 12 | 32 | 312 | 312 | 382 | 382 | 2.82 ms |
| 24 | 32 | 192 | 192 | 768 | 768 | 5.45 ms |

All two-anchor cases are marked insufficient. The unrelated borrowing controls emitted zero proposals. The related candidate ranked first in all cases, but tied two-anchor rankings cannot be interpreted as evidence. The dense cases each omit six forms, while the six- and twelve-anchor cases may propose at most ten. Do not compare raw proposal totals as a monotonic learning curve.

This development study validates a narrow substitution model. It is not a held-out historical-language benchmark, and its perfect emitted precision does not generalize to natural languages. Conditioned sound change, loan identification, semantic drift, indels, morphology reconstruction and unknown segmentation require later methods and independent evaluation. Process maximum resident memory was 116,948 KiB, including the TypeScript runner. End-to-end HDD service latency is measured separately.

## Reference provenance

The vocabulary pilot retains 70 WOLD forms across six languages and eleven concepts. The structural pilot retains twelve WALS values across four languages, with five unique language mappings. Kildin Saami has no values for the three selected features. Mandarin is excluded from structural linkage because two WALS varieties share its Glottocode. Neither missingness nor ambiguity is converted into a negative feature value.

The structural source is [WALS CLDF v2020.6](https://doi.org/10.5281/zenodo.23010827), revision `81298aa26d01fdc11b769bcc7fa87ad9e43d7ccd`, under CC BY 4.0. The original source is Dryer and Haspelmath, editors, 2013. Matthew S. Dryer's chapters 26, 81 and 85 describe affixing preference, constituent order and adposition order. Full chapter citations, original value references and license notices accompany the fixture. The affixing feature does not describe all morphology.

`evaluation/src/atlas/ingest/build-wals.ts` verifies pinned upstream Git blobs before producing the selected CSV files and bibliography. `loadWalsReference` verifies every fixture digest. Immutable database ingestion rejects changes to an existing source version. Runtime retrieval pins both vocabulary and structural source digests in each report. These sources remain reference-only and are excluded from adapter training.

The [database integration record](verification/l5-atlas-integration.json) covers eighteen actual PostgreSQL/HTTP verification phases, including source-pinned retrieval, transcription persistence, signed accounts, isolated ownership, retries, raw-byte integrity and deletion disclosure. Queue delivery and the interface have separate acceptance checks.
