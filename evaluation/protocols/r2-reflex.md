# R2 independent cognate-form benchmark

Parusan Natheeswaran · December 9, 2026

## Question

Given one supplied form in a related language and a small collection of paired cognates from other concepts, can a deterministic method predict the hidden, attested target sequence? The gold transcription and cognacy judgments come from published CLDF wordlists. This study defines its own partitions and metrics. It makes no comparison to an official SIGTYP leaderboard.

## Corpus and partition

Use the pinned Hattori Japonic v1.0 data for development. Reserve Birchall, Dunn and Greenhill Chapacuran v1.1.0 and the Indo-European portion of Kessler v1.0 for evaluation. Use Kessler's Navajo and Hawaiian for cross-family controls. Exclude unclassified languages. Retain published whole-form expert judgments with a single unambiguous membership, non-doubtful annotation, one form in that language for that concept, a Concepticon ID and 1–48 transcription tokens. Keep original row IDs and segmented strings. Exclude affirmative loan flags from positive cases and anchors. A blank loan field means unknown. The Kessler loan panel requires an affirmative target flag. Apply NFC per token and preserve segment boundaries without silently rewriting tokens.

Assign each global Concepticon ID the integer represented by the first eight hexadecimal digits of SHA-256 of UTF-8 `r2-v1/<id>`, modulo ten. Buckets 0–1 supply development anchors, 2–3 development queries, 4–6 reserved anchors, and 7–9 reserved queries. The two phases share neither families nor concept IDs. Within each family, calibration pairs are visible for its languages. No held-out concept contributes any anchor. This estimates prediction for a family with examples.

For each ordered language pair, keep at most 48 anchor concepts ordered by a fixed hash. Require five anchors for full-condition eligibility. For each query concept, rank the family's languages by hash and reserve the first half (rounded down) as donors; the remainder supply targets. This prevents a hidden target record from appearing as a visible query donor on another case. Within each panel and concept choose up to three distinct target languages using deterministic hash order over eligible pairs. Share gold only with the scorer. The pipeline records pair selection, anchor IDs, donor forms and source form IDs for audit. Keep identical source and target forms in the task and count them separately in analysis.

## Panels and methods

1. **Related.** Supply a single donor form from the target's source-annotated cognate set and non-loan or unmarked target, with native or unmarked cognate calibration pairs.
2. **Sparse.** Reuse every related case and keep only its first two anchors.
3. **Unrelated.** Use a Kessler donor from Hawaiian or Navajo and an Indo-European target with the same concept and a different cognate set. Pair its calibration words by meaning with different cognate labels. A prediction on this panel lacks the benchmark's asserted cognacy premise, even if its surface happens to match.
4. **Borrowed.** Use Kessler's positively flagged target loans with a non-flagged Indo-European donor sharing its concept and expert set. Fit on the same non-loan anchors as the related condition. Exact form recovery and hypothetical inheritance errors are separate. The source does not identify a direction of transfer for this experiment.

The predictor receives only two sequences per anchor, an opaque anchor ID and the donor query. It sees neither the panel, family, target form nor loan label. Compare four fixed methods. Copy returns the donor. Lookup returns a unique target seen for precisely that donor sequence, otherwise abstains. Alignment learns a position-independent plurality output (including deletion) for each donor token from unit-cost edit alignments, with one vote per anchor per correspondence; insertions are ignored. For unseen tokens use identity. For a tie choose identity if possible, otherwise abstain. For an empty prediction abstain. The conservative method uses the existing Atlas correspondence model, three distinct supporting concepts and its original consistency and full-coverage checks. Evaluate this component without the product's additional release filters.

## Scoring and stopping

Freeze sources, selection, learner, scoring and budget before running the reserved comparison. Use all scheduled cases, keep errors and abstentions in the denominator, and report exact forms, emission coverage, precision among emitted, unsupported or incorrect proposals, exact non-copy predictions, and mean edit distance in supplied segments among emissions. Report both changes relative to copying and per-family errors. Record elapsed compute and peak process resident memory on one host; record deterministic alignment work separately. Limit each case to 48 anchors, 48 segments per form, 250,000 alignment cells and five seconds. Surface any exceeded bound as a failure. Wall time and memory can vary across hosts and are excluded from the score checksum.

A useful result beyond copying requires exact non-copy forms in the reserved panel. Claim an improvement over copying only if exact totals exceed copying on the same scheduled cases; retain per-family tradeoffs. Report negative-control emissions even if a method performs well on positive cases. Preserve a null result. Do not tune against these answers. Model training, public release and changes to the application's proposal policy are later decisions.
