# R8 protocol for validating two-donor word prediction

Parusan Natheeswaran · December 23, 2026

Does the donor that more often matches the target language on earlier words make a better prediction for a new word? Can a separate policy withhold predictions when evidence is weak? This is one offline evaluation. The decisions below are fixed before running the predictor on the two new families.

## Development and scope

The exploratory R7 inventory supplied a second word from another language in the same expert cognate group wherever a calibrated donor was available. It used the inspected Japonic development cases. The donor with more exact copies across shared calibration words recovered 34/127 against 25 for the first donor and 24 for the second with fallback. R7 always answered.

The [development replay](../src/transfer/development.ts) reconstructs those choices. With the first eight shared examples in the primary donor's existing order, the same rule recovered 34/127. The selective policy below emitted 11 answers and recovered six. That is below both the coverage and precision targets. Keep the policy and targets fixed for validation. This study uses no model fitting, paid compute or application integration.

## Independent data

The [two wordlists](../fixtures/transfer-v1/NOTICE.md) contain 73 shared Concepticon IDs after excluding the 276 calibration and query concepts used in R2 and R3, including the development records reused in R4–R7. Neither family occurred in those earlier calibration or query schedules. Order these 73 by SHA-256 of UTF-8 `r8-split/<concept>`. Assign the first 32 to calibration, the next 10 to wrong-concept controls and the remaining 31 to queries. Thirty query concepts supplied eligible cases.

Use a single variety per nonempty Glottocode. Require a single record per language and concept, 1–48 NFC tokens and one unambiguous expert cognate judgment. Exclude known loans, placeholder judgments, boundary markers and slash-marked segments. Empty loan annotations are unknown, including those in the Turkic data. Only compare cognate IDs within a dataset and concept.

The [builder](../src/transfer/fixture.py) fixes every ranking using domain-specific SHA-256 order. For each family and query concept, partition languages into disjoint donor and target halves. Schedule up to two distinct targets per concept per family. Choose the first donor without considering the availability of a second. All related query words must share a cognate set. Require eight other concepts for which both donors and the target share a cognate set within each concept. If no second donor qualifies, retain the primary pair and eight pairwise calibration words. All methods receive the same eight examples for that case.

| Target family | Related | With two donors | Wrong concepts | Cross-family |
| --- | ---: | ---: | ---: | ---: |
| Turkic | 60 | 47 | 47 | 41 |
| Tungusic | 58 | 27 | 27 | 26 |
| Total | 118 | 74 | 74 | 67 |

Require at least 20 related cases, 10 with two donors and 10 of each control type per family. Reject duplicate related targets, hidden records exposed as examples or donors, and any missing or duplicated predictions. Repeated concepts and donors make these descriptive counts. The schedule has been inspected for eligibility and size only.

- **Wrong concepts.** For each paired case replace both query words with words for two different decoy concepts. Preserve both donor languages, calibration and hidden target.
- **Cross-family.** When possible, provide two words for the correct concept from the other family. Those two share an expert cognate group. Supply calibration words for matched meanings with shared cognacy inside the donor family only. The comparison concerns evidence for a correspondence across the supplied families. A coincidental match or possible loan cannot establish such a correspondence.

## Method

The [prediction function](../src/transfer/policy.ts) receives one or two token sequences and eight calibration rows. It sees no identity, answer, other query or panel label. Answer keys stay outside the prediction process.

1. Count how often each donor exactly matches the calibration target. Copy the second donor only if its count strictly exceeds the first. Keep the first on ties and when the second is unavailable.
2. For the selective method require two donors. Emit the chosen form when they agree exactly and the better donor has at least two calibration hits. Also allow a token edit distance of at most one when the better donor has at least six hits. Otherwise abstain.
3. Compare with always copying each donor and with the R2 alignment method using all eight examples for each donor independently. The alternate baselines fall back to the primary on single-donor cases.
4. Allow one CPU process and 60 seconds for all 259 predictions. Preserve R2 limits of 250,000 cells and five seconds per alignment call. Any failure stops the evaluation. Record predictions before loading the scoring key and require an identical replay before scoring.

## Pass criteria

Score exact token sequences. Report forced and selective results separately. Count gains and losses against primary copying. Abstaining on a previously correct answer counts as a loss. Every emission on either negative panel counts as unsupported. The [scorer](../src/transfer/score.ts) reports both families, all related cases, the two-donor subset and both controls, with separate related breakdowns by concept and chosen donor.

- Forced choice must exceed each of the four baselines in exact count on both the 118 related cases and the 74 paired cases. Gains must span at least two concepts. Neither family may fall below primary copying.
- Selective predictions must cover at least 10% of all 118 related cases. At least 60% of emitted related answers must be exact, limiting wrong answers to 40% of emissions.
- Allow at most one unsupported selective prediction on each of the two negative panels.
- Require a complete independent [Python reconstruction](../src/transfer/audit.py) of examples, predictions, totals and decision. Report any concentration of gains in one donor.

Advance only if every condition passes. Failure keeps the method outside Atlas and closes this evaluation to tuning. No result on this schedule alone authorizes use for an unknown language. Future variants need fresh evidence.

## Reproduction

Use the [locked fixture](../fixtures/transfer-v1/manifest.json), Node 24 with repository dependencies and Python 3 from the repository root. The original recording invoked `npx tsx evaluation/src/transfer/run.ts predict` then `npx tsx evaluation/src/transfer/run.ts score`. Both refuse to overwrite existing evidence. To verify retained evidence, run the following.

```sh
python evaluation/src/transfer/fixture.py --verify
npx tsx evaluation/src/transfer/development.ts
npx tsx evaluation/src/transfer/run.ts verify
python evaluation/src/transfer/audit.py
```
