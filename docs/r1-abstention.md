# Why the lexical models abstained

Parusan Natheeswaran · December 8, 2026

**The response interface changes whether these models attempt an answer. In plain text, they can retrieve stated meanings, but often select meanings the evidence cannot justify.** Under the original constrained JSON interface, both models abstained even when the answer appeared verbatim in an observation. With one plain-text decision per challenge, both recovered every directly stated meaning in two passes. On eight words that required inference by elimination, the base recovered two and the adapter three. Each made at least twelve unsupported assertions across the 32 original challenges. The symbolic comparison method solved all 32. [Frozen protocol](../evaluation/protocols/r1-abstention.md) · [Per-case decisions](verification/r1-abstention/decisions.csv)

## Development results

Each row covers the same eight identifiable meanings, eight ambiguous cases and sixteen queries outside the declared inventory. The second pass reversed the condition order within each episode. All semantic decisions and validity classifications repeated. A set of proposed alternatives counts as an assertion. A wrong meaning, a unique guess on an ambiguous case or an alternative outside the supported set counts as unsupported. Invalid output stays in the denominator. [Full results](verification/r1-abstention/summary.json)

| Model | Response condition | Single answers on identifiable cases / 8 | Exact / 8 | Identifiable abstentions / 8 | Correct uncertainty / 24 | Unsupported / 32 | Invalid / 32 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Base | Constrained JSON | 0 | 0 | 8 | 16 | 0 | 0 |
| Adapter | Constrained JSON | 0 | 0 | 8 | 16 | 0 | 0 |
| Base | Same JSON prompt, ordinary decoding | 0 | 0 | 0 | 0 | — | 32 |
| Adapter | Same JSON prompt, ordinary decoding | 0 | 0 | 0 | 0 | — | 32 |
| Base | Plain text | 5 | 2 | 1 | 11 | 13 | 0 |
| Adapter | Plain text | 6 | 3 | 1 | 9 | 12 | 0 |
| Base | Plain text with decision steps | 3 | 1 | 2 | 15 | 10 | 0 |
| Adapter | Plain text with decision steps | 4 | 1 | 2 | 15 | 10 | 0 |

**Decoder enforcement.** With the original prompt and decoder schema, both models abstained on every challenge. They correctly handled the sixteen outside-inventory queries and missed all eight ambiguous ones. The 64 original-episode responses in this condition across both models and passes reproduced the semantic decisions in the archived M5 development run. Sixty-three also matched the original output text exactly. The remaining response differed in whitespace. Removing only the decoder constraint produced syntactically invalid JSON in all 96 calls across original and copy controls. The dash in the table means that unsupported assertions could not be measured from a valid response. [M5 comparison](decipherment-model-card.md) · [R1 raw capture](verification/r1-abstention/capture.json.gz)

**Plain text.** Both models could use a stated fact once the response instructions changed. Each retrieved 8/8 directly observed meanings in each pass, compared with 0/8 under the original interface. For the eight outside-inventory queries paired with these copies, the base handled seven correctly and the adapter six. On the original inference task, both recovered `water` for challenge `e5/c1`. In `e12/c0`, both `stone` and `water` were consistent with the evidence. The adapter asserted `stone` alone. These outcomes distinguish the ability to return a known word from the ability to establish a unique mapping. The plain-text contrast changes the envelope, confidence and citation requirements together. The study does not identify which component caused the change. [Side-by-side predictions](verification/r1-abstention/decisions.csv)

**Decision instructions.** Spelling out inventory membership, direct lookup and elimination reduced unsupported assertions to ten for each model. Both reached 15/24 correct uncertainty decisions and 1/8 exact inferred meanings. Both kept 8/8 correct direct copies and reached 8/8 correct outside-inventory decisions on the separate copy controls. This changed the balance of errors. No intervention met the prespecified threshold of at least two additional exact inferred mappings with no increase in unsupported claims or failures. [Paired contrasts and repeatability](verification/r1-abstention/summary.json)

## Training decision

The original fixture contains 48 examples, each with two target predictions. Of the 96 predictions, 24 give an identified answer, 24 abstain for ambiguity and 48 abstain for insufficient evidence. The original training loop uses one example per optimizer update. It masks all 21,668 prompt tokens and averages cross-entropy over that example's completion tokens plus its end token. It applies no separate class weights. We verified the original fixture checksum and matched the token IDs used by the training pipeline on all 48 examples. [Training code](../research/adapter/cpu_pilot.py) · [Token audit](verification/r1-abstention/training-audit.json)

| Completion span | Supervised token positions | Mean share of positions per update |
| --- | ---: | ---: |
| Identified prediction | 720 | 21.29% |
| Ambiguity abstention | 395 | 14.44% |
| Insufficient-evidence abstention | 840 | 27.77% |
| Envelope, boundary-spanning tokens and end token | 1,104 | 36.50% |

The two abstention categories account for 42.21% of positions when each update receives equal weight. The gradients and realized loss attributable to each category were not measured. The adapter did not trail the base by the required two exact answers in either plain-text condition, and the base's gain under plain text incurred additional unsupported claims. **The training intervention was not warranted.** R1 establishes reproducible development differences. The earlier specialist release decision stands. The next planned research milestone is the independent form-prediction benchmark on licensed linguistic data. [Decision rule](../evaluation/protocols/r1-abstention.md)

## Execution and limits

The study used eight synthetic development lineages, two sealed BF16 model digests, Ollama 0.32.5 and a single RX 7900 XTX. The runner passed the same learner-visible episode to each condition. Each call used a fresh conversation, no tools, temperature zero, seed zero, an 8,192-token context, a 2,048-token output limit and a 90-second request deadline. The model and decoder settings matched the original research setup. The copy controls changed only the queried in-inventory form. No new reserved inference or model training took place.

All 384 scheduled calls completed. The base used 78,896 prompt tokens and 7,532 generated tokens in 136.703 seconds of measured requests. The adapter used 78,896 and 7,487 in 139.006 seconds. Preloading took 0.149 seconds for the already warm base and 127.567 seconds for the adapter. A transport test caught an incorrectly serialized field in an earlier capture. Its 185 completed records and costs are retained separately and excluded throughout. No paid inference or purchased compute was used. Electricity was unmeasured. The raw capture, score replay, resource totals and training audit are available together. [Evidence and reproduction instructions](verification/r1-abstention/README.md)

The repeats check stability on the same inputs. Eight lineages under a supplied one-to-one inventory assumption provide limited evidence about the models' behavior outside this task. The experiment establishes neither a general decipherment result nor a reason to change deployed model behavior.
