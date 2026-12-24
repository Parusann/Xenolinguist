# R5 results for choosing one more observation

Parusan Natheeswaran · December 20, 2026

**Retire the token-overlap rule.** On 127 Japonic development queries, asking for one more paired word recovered 24 exact forms with the rule and 23 with a fixed random choice. Copying the query recovered 25. The [protocol](r5-protocol.md) required the rule to beat all three baselines and the uniform random expectation. It was [committed before scoring](https://github.com/Parusann/Xenolinguist/commit/b3a0bf768d94b51f362d2eac3639711a94519bb0).

## What changed

Each method started with the same two paired words. The rule favored offers containing query tokens absent or rare in those words. Each selection revealed a single target. The alignment predictor stayed fixed.

| Method | Exact / 127 | Exact with a change | Wrong | Abstained | Gained | Lost | Unsupported / 8 controls |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Two examples | 23 | 0 | 100 | 4 | 0 | 0 | 7 |
| Random third example | 23 | 1 | 97 | 7 | 2 | 2 | 6 |
| Chosen third example | 24 | 1 | 92 | 11 | 2 | 1 | 3 |
| Copy the query | 25 | 0 | 102 | 0 | 2 | 0 | 8 |

Gains and losses compare each method with the two-example prediction. The two selection methods chose different examples 109 times. Both gained one changed form and restored one correct copy. The rule's one-answer edge came from losing one fewer correct copy. A uniform random choice averaged 23.240767 exact answers across the 127 queries.

Removing the two queries whose donor spelling also appeared among the offers left all four exact counts unchanged on 125 cases. The chosen example produced fewer wrong predictions and fewer unsupported claims than both alignment comparators. It still made three unsupported claims on eight historical controls. All 135 starting predictions and 1,928 single observations completed within budget.

## Where a better choice could help

Only six of 104 initial misses had any useful third example. Two could restore copies, and four could recover a changed form. Nine of the 23 correct starting predictions could be spoiled by a poor choice. All 23 had a choice that preserved them. Choosing with access to the answers could therefore reach **29 of 127**. The other 98 misses persist with every offer.

- For `h i t o ts u`, the rule chose `ts u n o` and recovered the exact `h i t o t u`. Three of 17 offers worked.
- For two queries with `t u m e` and target `ts u m e`, it chose `m o e r u` both times. This donor overlaps three query tokens and omits the initial token that needed to change. Three of 17 offers worked per case. These two queries share a transformation, so the four recoverable changed cases represent three distinct transformations.

## Follow-up after scoring

These diagnostics use the answers and do not enter the R5 decision. They separate limits of the selection rule from limits of the fixed predictor.

Keeping both starters and trying all 13,134 unordered pairs of extra examples made **35 of 127** answers attainable. All 29 cases attainable with one extra remained attainable. Each of the six additions required a change, and only one or two pairs per added case succeeded out of 36–66 choices. Choosing two extras uniformly would average 23.778438 exact answers. The 35-case ceiling requires knowing which pair works for each query.

The alignment predictor maps every occurrence of a token to the same single token or deletion. To find an upper bound, first allow any such mapping, then require each change or deletion to occur in at least one alignment among all the pair's examples. Always permit copying and ignore vote counts. The resulting categories are disjoint.

| Constraint | Cases |
| --- | ---: |
| Target has more tokens than the query | 31 |
| Length permits an answer but repeated tokens require inconsistent mappings | 14 |
| Some consistent mapping exists but every solution needs an unobserved mapping | 42 |
| Observed mappings suffice in principle but no two extra examples work together with the starters | 5 |
| At least one pair of extra examples succeeds | 35 |

Even the relaxed bound using all observed mappings reaches only 40 cases, including 25 copies. A practical next experiment is to measure whether recurring insertions in aligned examples can produce correct longer forms. Count new correct and incorrect proposals together and retain the unrelated controls. Keep training and application changes on hold.

## Evidence and replay

The [summary](verification/r5-observation/report.json) contains the decision, exclusions and four pinned input digests. The [case archive](verification/r5-observation/cases.jsonl) records every choice and single-reveal prediction. In the [follow-up rows](verification/r5-observation/limits.json), `pairs` counts trials, `hits` counts exact trials, `possible` tests consistent mapping and `supported` adds the observed-evidence restriction.

```sh
npm run evaluate:observation
python evaluation/src/reflex/audit_observation.py
python evaluation/src/reflex/audit_limits.py
```

TypeScript checks the retained files byte for byte. The Python checks independently reconstruct every prediction and both mapping bounds. To recreate the follow-up in a fresh output directory after the [initial recording](r5-protocol.md#reproduction), run `npx tsx evaluation/src/reflex/observation-limits.ts record`. Recording refuses to overwrite an existing file.

This study reuses development queries and controls, with shared language pairs and concepts. It supplies no independent performance or safety estimate. All derived forms retain the [Hattori and Kessler credits and CC BY 4.0 license](../evaluation/fixtures/reflex-v1/NOTICE.md).
