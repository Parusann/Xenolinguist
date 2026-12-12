# R3 three-action selector on held-out wordlists

Parusan Natheeswaran · December 9, 2026

**The selector failed the predeclared acceptance criteria.** On 48 held-out related forms it recovered one exact transcription, the same as unmodified Qwen. Copying the donor recovered two. The selector reduced unsupported proposals on 24 unrelated controls from eleven to four. The allowed maximum was one. The candidate is retired. [Frozen protocol](../evaluation/protocols/r3-selector.md) · [Reserved counts](verification/r3-selector/reserved.json)

## What limited the result

Only two of the 48 attested answers occurred among the forms the selector could choose. Both were exact copies in the Tupían panel. Both model arms copied `p i r a r` correctly and abstained on `s u r u w i`, also an exact copy. Alignment offered a distinct form on 28 related cases and every one was wrong. Even perfect choices among these options could only tie copying. This ceiling was measured after the holdout run. [Case-by-case decisions](verification/r3-selector/reserved.cases.jsonl)

The separate lookup baseline supplied the only exact changed form. In one Burmish case, lookup matched the donor to a visible calibration example that already contained the attested target `g o k ⁵³`. Alignment supplied `g o ʔ ⁵`, which both models accepted. Lookup was a comparator outside the selector's action set. Its single hit measures reuse of an observed pair. [Held-out inputs](../evaluation/fixtures/selector-v1/reserved.inputs.jsonl) · [Recorded options](../evaluation/fixtures/selector-v1/reserved.requests.jsonl)

| Method | Exact / 48 related | Related proposals | Wrong related | Exact changed | Unsupported / 24 controls |
| --- | ---: | ---: | ---: | ---: | ---: |
| Copy donor | 2 | 48 | 46 | 0 | 24 |
| Alignment | 1 | 36 | 35 | 0 | 6 |
| Lookup | 1 | 1 | 0 | 1 | 0 |
| Atlas conservative | 0 | 0 | 0 | 0 | 0 |
| Always abstain | 0 | 0 | 0 | 0 | 0 |
| Choose from anchor accuracy alone | 1 | 4 | 3 | 0 | 0 |
| Unmodified Qwen | 1 | 42 | 41 | 0 | 11 |
| Fitted selector | 1 | 36 | 35 | 0 | 4 |

The selector emitted a form on 75% of related cases. Its precision was 1/36 (2.8%), below the required 50%. Its one exact form gives 2.1% exact coverage. On Burmish it recovered 0/24, made 19 wrong related proposals and emitted on 1/12 cross-family controls. On Tupían it recovered 1/24, made 16 wrong related proposals and emitted on 3/12 controls. Every scheduled holdout case returned a valid score distribution. [Panel and family counts](verification/r3-selector/reserved.json)

## Design and custody of the holdout

The BF16 Qwen3-4B-Instruct-2507 base supplied a shared three-action score distribution. One arm used those scores directly. The other added a linear decision layer with 24 fitted coefficients, trained on 48 balanced examples from Japonic development calibration pairs. The inputs included the paired transcriptions and the exact prediction rates when each visible pair was held out in turn. Both arms saw the same evidence, with identical token IDs, weights and precision in the base model. The final 72 examples came from two additional public source families and covered 67 concepts absent from every R2 calibration set and answer key. Each family supplied 24 related queries and 12 meaning-matched cross-family controls. Possible model pretraining exposure, sparse loan annotations and the two-family sample limit generalization. [Source credits](../evaluation/fixtures/selector-v1/NOTICE.md) · [Dataset manifest](../evaluation/fixtures/selector-v1/manifest.json) · [Model and runtime lock](../evaluation/protocols/r3-runtime.json)

1. Commit `760c859` froze the holdout, recipe, scorer and model. Initial probability capture failed validation on 42/48 training and 21/24 development examples. The runtime could choose a grammatical letter while omitting another allowed letter from its top-three probability list. Fitting stopped before producing a candidate. All 72 attempts are retained. [Training archive](verification/r3-selector/initial-train.json.gz) · [Development archive](verification/r3-selector/initial-development.json.gz)
2. Commit `d80a505` froze a corrected acquisition method. Giving all three action letters the same logit offset preserved their relative odds. The new schedules excluded every attempted prompt, training pair/query combination and development case ID. The reserved schedule, recipe and pass criteria retained their original identities. All 48 new training and 24 new development cases produced complete distributions. On development the fitted selector recovered 3/16 related forms and emitted on 1/8 controls. [Protocol amendment](../evaluation/protocols/r3-selector.md) · [Development counts](verification/r3-selector/development.json)
3. Commit `0d653ab` sealed the head and development evidence before the single reserved capture. The collector checked the committed bytes, recorded each attempt before inference and ran each reserved case once. The TypeScript replay refits the head and reproduces the reports. A separate Python implementation recomputes each model choice from its original response and checks the panel counts. [Sealed head](verification/r3-selector/head.json) · [Original reserved responses](verification/r3-selector/reserved.json.gz) · [Independent recount](../evaluation/src/selector/audit.py)

The corrected study used 144 forwards, 59,349 input tokens, 144 output tokens and 56.831 seconds of recorded capture time on the local Radeon RX 7900 XTX. The unsuccessful acquisition added 72 forwards, 30,127 input tokens, 72 output tokens and 29.828 seconds. These totals cover scheduled study calls. Model loading, neutral engineering probes and offline fitting are outside those timings. Paid compute cost was zero. [Training responses](verification/r3-selector/train.json.gz) · [Development responses](verification/r3-selector/development.json.gz) · [Reserved resource counts](verification/r3-selector/reserved.json)

## Replay

With the locked project dependencies installed, run the following from the repository root. Replay reads the published responses locally and requires neither a GPU nor a model download.

~~~sh
python evaluation/src/selector/fixture.py --verify
npm run evaluate:selector
python evaluation/src/selector/audit.py
~~~

The first command reconstructs the reserve from the original licensed tables and checks its bytes. The second rebuilds the three schedules, tests score validation, refits the coefficients and compares all report and decision files. The third independently recalculates both model actions for each reserved case and checks the initial acquisition failure counts. The exact native capture settings and SHA-256 checks are in the [runtime launcher](../scripts/selector-runtime.ps1) and [collector](../evaluation/src/selector/capture.py).
