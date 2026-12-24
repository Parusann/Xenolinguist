# R10 protocol for repeated sounds

Parusan Natheeswaran · December 23, 2026 · Development study

In the R9 Japonic analysis, changing both occurrences of one token could fix one position and damage another. Can neighboring transcription tokens tell us which occurrence should change? Compare one rule with copying and the original R2 alignment. Keep all three outside Atlas. A pass permits planning a new independent test only.

## Select examples before prediction

The [source notice](../evaluation/fixtures/position-v1/NOTICE.md) identifies both wordlists. The [schedule builder](../evaluation/src/position/schedule.py) verifies local archive contents and excludes the 276 Concepticon IDs used for calibration or queries in R2 and R3, plus the full 73-ID R8 inventory. R4–R7 and R9 reused earlier development material. Across the two new sources, sort the 301 remaining IDs by a fixed hash, allocating the first 180 to calibration and 121 to queries. All roles and tie breaks use deterministic hashes. The [manifest](../evaluation/fixtures/position-v1/manifest.json) records the split, counts and byte identities.

Use one variety per distinct nonempty Glottocode in the specified CLDF families. Exclude reconstructed Proto-Alor-Pantar. Require one form per language and concept, one non-doubtful expert judgment, a non-placeholder group, no marked loan, and 1–48 NFC transcription tokens excluding question marks, plus signs and underscores as standalone tokens and any token containing a slash. Both wordlists leave loan flags blank. Borrowing remains possible.

Split each family's languages in half per query concept. Only the donor half supplies input words. Require a repeated donor token and the same expert cognate group for donor and target within that concept. Within each language pair, calibration uses other concepts with the same within-concept cognacy requirement. Exclude calibration donor forms identical to the query. Prefer the donor with the most qualifying examples up to 48 and require at least 12. Keep at most six unique targets per family and concept. A hidden record may never appear in any input. Selection uses eligibility metadata and donor tokens, without comparing predictions with answers.

| Donor family | Related | Rotated | Cross-family |
| --- | ---: | ---: | ---: |
| Timor-Alor-Pantar | 35 | 35 | 35 |
| Pama-Nyungan | 91 | 91 | 86 |

There are 126 primary targets across 44 concepts. Cases share words, concepts, languages and calibration examples. The counts are descriptive. They do not represent independent trials or an unselected population.

- Rotate calibration targets by one position while keeping the source, languages and example count fixed.
- For each primary donor, seek a target language in the other family with the greatest number of shared calibration concepts, breaking ties by overlap with the primary list then hash. Do not reuse an outside target language for a given donor and query concept. Match by concept only across datasets, prefer the primary calibration list, cap at the original count and require at least eight. Five queries lack such a control. There is no reference answer across families.
- On controls count any emitted form different from the donor as an unsupported change. Copying makes no changes. A copied fallback never counts as a successful recovery on a control.

## Freeze the comparison

Each call sees one donor form and ordered calibration pairs. It has no metadata, case ID, answer or other query. Allow at most 250,000 alignment cells and five seconds per case and 60 seconds of prediction overall. Use CPU only, with no fitting, network requests or model calls. Abort on a budget failure.

1. Copy the donor verbatim.
2. Use the [R2 plurality](../evaluation/src/reflex/predict.ts) on unit-cost edit alignments. Each pair votes once per distinct mapping, including deletion. Diagonal steps take priority over deletion then insertion in backtracking. Ignore insertions in prediction. Copy unseen tokens, favor identity on ties and abstain on unresolved ties or an empty word. Keep deletion slots in the record.
3. Start the [context rule](../evaluation/src/position/policy.ts) from a copy. Use uniquely aligned pairs only. Match each repeated donor token separately by its immediate left or right neighbor, including the edge on that side. For each cue count one vote per distinct donor spelling, discarding spellings with conflicting outputs for that cue. Include deletions. A side with no strict majority is silent. A single eligible spelling can win a side.
4. For a given repeated token, require a winning side at every occurrence. A winning deletion or disagreement between winning sides anywhere vetoes the whole token. Require at least two different outputs across the occurrences and two distinct supporting donor spellings in total. Apply every qualifying contrast simultaneously. Keep all other tokens unchanged. Record zero-based positions and supporting anchor indices for both changed and retained occurrences of each accepted contrast, keeping the first matching example of each spelling per cue.

Record all 373 predictions before reading the key for scoring. The [runner](../evaluation/src/position/run.ts) requires a byte-identical replay before opening the key. Both output files are create-only. The [independent Python audit](../evaluation/src/position/audit.py) checks source records, provenance, predictions, evidence, metrics and decision.

## Score and stop

Score complete sequences after removing deletion slots. Report exact, wrong, abstained and total token edit distance on emitted words. Compare methods on all related cases and separately on the same cases where context actually changes the donor. Report totals and both families.

For each source position, collect its possible outputs, including deletion, across **all** minimum-cost donor-to-answer alignments. An output is supported if all paths agree with it, ambiguous if some do and contradicted if none do. Score all emitted positions, all changed positions and all occurrences of repeated tokens separately. Count a word as divergent if two occurrences of the same token have disjoint output sets. This is a conservative diagnostic. It includes deletion and says nothing about historical cause.

The [decision](../evaluation/src/position/score.ts) requires all five conditions.

| Condition | Required evidence |
| --- | --- |
| Words | More exact words than both controls on the full related panel and the changed subset. At least two concepts with a hit missed by both baselines. No family falls below copying overall. |
| Coverage | Change at least 10% of related words across five or more concepts, including both families. |
| Precision | At least half the changed words are exactly right, with at least one change. |
| Positions | At least two thirds of changes supported, at most one fifth contradicted and fewer contradicted repeated positions than copying on the changed subset. Require at least one change. |
| Controls | Both control panels populated, at most one unsupported context change on each. |

Stop on any failed condition, including a failure on whole words despite better edit distance. Do not tune on these cases, R8 or the previous reserves. An unsupported change is a failure even if it looks plausible. No automatic suggestions, public release or training expenditure follows from this study.
