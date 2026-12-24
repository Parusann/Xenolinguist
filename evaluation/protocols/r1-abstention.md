# R1 development-only lexical diagnosis

Author: Parusan Natheeswaran

Freeze this protocol before running inference. The question is whether decoding constraints, response instructions or uncertainty policy suppress supported lexical answers. Use the existing model pair and Ollama 0.32.5. No training or reserved evaluation is part of the primary comparison.

## Cases and controls

Use every lexical episode from `createCorpus('development')` in generator order. Eight lineages contribute 16 episodes with eight identifiable mappings by elimination, eight ambiguous mappings and 16 queries outside the inventory. Separately, in each three-anchor episode replace only the in-inventory challenge form with the first visible observation's form. This adds eight directly stated answers paired with eight outside-inventory queries. Recompute control truth from the reference solver. Keep the original scores and control scores separate. Check the existing symbolic method on the original cases and lookup on the direct controls. Generate prompts exclusively from learner-visible data.

## Matched conditions

Use the sealed M5 BF16 base and candidate, identical episode JSON, no tools, a fresh context per call, temperature and seed zero, 8,192 context tokens, 2,048 output tokens and the original 90-second per-call deadline. Preload outside this deadline. Use the following four conditions.

| Condition | Change |
| --- | --- |
| schema | Original structured prompt v2 and original schema-constrained decoding. |
| json | Identical messages, with Ollama's format field omitted entirely. The prompt still requests the JSON envelope. |
| text | Preserve the same linguistic prior and uncertainty instructions. Replace the envelope, confidence and citation instructions with one plain-text decision per challenge. Unconstrained decoding. |
| procedure | Identical plain-text interface, with explicit steps for membership, direct lookup and elimination. The decision standard and available evidence stay fixed. |

Run every case under every condition twice for each model. Cycle condition order by episode and reverse it for the second pass. The repeat measures consistency on these same cases. It does not enlarge the sample. Compare schema to json for decoder enforcement, json to text for the bundled response-interface change and text to procedure for decision instructions. Retain every attempted response, elapsed time, token accounting, run settings and exact requests. Score malformed, missing or truncated responses separately from abstentions. Do not repair or retry individual predictions. An interrupted capture can resume only from fully written rows under the same protocol, code and runtime. Replay the retained responses without inference.

## Scoring and decisions

Measure identifiable answers attempted, exact answers, identifiable abstentions, correct uncertain decisions, unsupported assertions (including a single guess on an ambiguous case), and parsing/runtime failures. Validate plain text without access to the answers. A line takes the form `id: meaning`, `id: ambiguity`, `id: insufficient-evidence` or `id: meaning | meaning`. Unique unsupported words count as assertions. Accept an exact set for an ambiguous query. Compare semantic decisions across interfaces, and preserve the original scorer's validity/citation checks separately for the JSON interfaces. Never infer missing answers from explanations. Report both runs and changes by case, with direct copies reported separately.

Call a contrast reproducible when the same changed semantic decision or response validity occurs on the same case in both passes. Label an intervention useful only if both passes gain at least two exact mappings out of eight against the preceding condition, with no increase in unsupported assertions or failures on the original 32 items. A rise only in unsupported claims is a stop signal. Report other differences descriptively. A flat result under a condition is a result, not evidence of causality.

Audit the actual training fixture against its recorded SHA-256, count targets by policy and inspect token masking, reduction and optimizer update weighting. Target frequency is a hypothesis, not a loss weight. Test one class-balance intervention only if the base gains at least two exact mappings over schema without more unsupported claims or failures and the candidate trails that base by at least two exact answers under the same improved interface in both passes. This would isolate a plausible training-specific deficit. In that event, double the identified prediction tokens' loss weight, keep the original recipe otherwise fixed, and evaluate only on development with the qualifying interface (earliest qualifying condition). Otherwise retain both original weights. Record costs and the evidence for the training decision. No purchases or new final-set calls.
