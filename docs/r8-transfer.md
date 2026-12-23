# R8 results for choosing between two related words

Parusan Natheeswaran · December 23, 2026

**Keep the method out of Atlas.** The chooser recovered 19 of 118 related words on two new language families. Copying the primary donor recovered 15, but the stronger alignment baseline recovered 24. The selective rule answered 11 queries, one short of the required 12. It made no claims on the 141 controls.

The [protocol](../evaluation/protocols/r8-transfer.md), examples, scoring rules and independent checks were [committed before prediction](https://github.com/Parusann/Xenolinguist/commit/67dbe0e0dc0a5bdf375fea86926763c40454d66b). The experiment used the [Turkic and Tungusic wordlists](../evaluation/fixtures/transfer-v1/NOTICE.md). It excluded all 276 concepts used in earlier word-form experiments. There were 118 distinct related targets across 30 concepts, with two donors available for 74 targets. The other 44 retained the primary donor.

## Choice and coverage

Given eight calibration words, the chooser copied the donor that more often matched the target language exactly. Ties kept the first donor. Selective prediction also required two identical or nearly identical donor words and sufficient calibration agreement. The primary and alternate alignment baselines used the same eight examples. Alternate methods fell back to the primary when needed.

| Method | Exact / 118 | Wrong | Abstained | Exact with two donors / 74 | Turkic / 60 | Tungusic / 58 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Copy primary | 15 | 103 | 0 | 13 | 11 | 4 |
| Copy alternate | 18 | 100 | 0 | 16 | 14 | 4 |
| Align primary | 22 | 85 | 11 | 18 | 14 | 8 |
| Align alternate | 24 | 80 | 14 | 20 | 18 | 6 |
| Choose a donor | 19 | 99 | 0 | 17 | 15 | 4 |
| Choose or abstain | 7 | 4 | 107 | 7 | 7 | 0 |

The chooser selected the second donor 18 times, changing 14 answers. Compared with copying the first donor it gained four exact answers and lost none. The gains came from four concepts and four donor varieties, all Turkic. The chooser fell below both alignment methods overall and on the two-donor subset.

For example, on case `0aa90c6f09b789f340bf`, the South Altai donor matched four calibration words and Tatar matched none. Choosing South Altai recovered the Kirghiz target `ʥ a t` instead of `j a t`. The selective rule abstained here, as it did on all four gains.

## Selective prediction

| Requirement | Observed | Decision |
| --- | --- | --- |
| Forced choice beats all four baselines overall and with two donors | 19 vs best 24 overall, 17 vs best 20 paired | Fail |
| Answer at least 10% of related queries | 11/118 (9.3%) | Fail |
| At least 60% of answers exact | 7/11 (63.6%) | Pass |
| At most one unsupported answer in each negative panel | 0/74 wrong-concept and 0/67 cross-family | Pass |

Ten selective answers were Turkic and seven were correct. The single Tungusic answer was wrong. All seven correct answers were already available by copying the primary donor. In all four errors the donors agreed with each other. For example, on `bf65c526e66c66c73770` both supplied `a j` while the attested Khalaj form was `h aː j`.

The wrong-concept controls replaced both donor words with different meanings and retained calibration. The cross-family controls supplied words for the correct meaning from the other family. Seven paired cases lacked an eligible cross-family control. Any emission counted as unsupported. The forced chooser emitted on every control. Alternate alignment emitted on 67 of 74 wrong-concept cases and 27 of 67 cross-family cases. Its higher related exact count alone cannot justify automatic proposals.

## What the available options could cover

A separate [inventory after scoring](../evaluation/src/transfer/inventory.py) checked whether any candidate contained the answer. This upper bound uses the answer key. It does not measure prediction accuracy.

| Cases | Either copy | Either alignment | Any of the four | None |
| --- | ---: | ---: | ---: | ---: |
| All 118 | 24 | 29 | 30 | 88 |
| With two donors, 74 | 22 | 25 | 26 | 48 |
| Turkic, 60 | 19 | 21 | 22 | 38 |
| Tungusic, 58 | 5 | 8 | 8 | 50 |

Six cases had a correct alignment that neither copy could supply. Only one case had a correct copy that neither alignment supplied. A future development study should test how often repeated sound correspondences support a correct change and how many incorrect changes they also support. Use independent data for any subsequent performance claim. Keep this evaluation closed to tuning.

This study assumes supplied cognate relationships and segmented words. It does not establish that an application can discover those relationships. The small number of selective predictions, family differences, repeated concepts and possible unmarked loans limit generalization.

## Evidence and replay

The [report](verification/r8-transfer/report.json) includes every decision criterion and separate counts by family, concept and selected donor. The [predictions](verification/r8-transfer/predictions.jsonl) and [scorer key](../evaluation/fixtures/transfer-v1/gold.jsonl) share case IDs. The [manifest](../evaluation/fixtures/transfer-v1/manifest.json) lists the partitions and file hashes. TypeScript regenerated identical prediction and report bytes. The independent Python audit traced the source records, verified separation and reconstructed all 259 predictions and the final decision.

```sh
python evaluation/src/transfer/fixture.py --verify
npm run evaluate:transfer
python evaluation/src/transfer/audit.py
python evaluation/src/transfer/inventory.py
```
