# Reproduce the R1 lexical diagnosis

The frozen protocol defines all four conditions, the positive controls and the rule for a training intervention. The main report interprets the results. [Protocol](../../../evaluation/protocols/r1-abstention.md) · [Study report](../../r1-abstention.md)

## Replay the predictions

With the locked project dependencies installed, run from the research checkout. Replay reads the compressed capture, checks its SHA-256, regenerates the development schedule, verifies each message and model identity, scores the raw outputs and compares both the summary and every field in the side-by-side decisions table. It makes zero model calls. The capture manifest identifies the source commit and records portable hashes of the protocol and evaluation code. Use the R1 results revision to reproduce this analysis.

The usual project command is `npm run evaluate:abstention`, which also runs in Linux and Windows CI. The equivalent command below uses the prepared workspace's pinned Node runtime.

~~~powershell
. ./scripts/research-env.ps1
& $ResearchWorkspace.Node node_modules/tsx/dist/cli.mjs evaluation/src/decipherment/r1-report.ts verify docs/verification/r1-abstention
~~~

`capture.json.gz` contains a single JSON object. Its `records` array contains the messages, options, condition, model arm, pass, episode, raw Ollama response and elapsed wall time for each call. The internal request sentinel `format: null` instructs the corrected transport to omit the wire field. The transport regression test inspects the serialized HTTP body for all three supported modes.

`summary.json` contains the separate denominators, original JSON scores, repeatability, paired contrasts, positive controls and decision about training. `decisions.csv` records the canonical semantic prediction for every original and positive-control item in both passes. `training-audit.json` records the original target counts and the measured fraction of supervised token positions per update.

## Reproduce live inference

The prepared HDD workspace has the original BF16 model pair and a portable copy of Ollama 0.32.5. For a new host, use the model identities in the [M5 runtime seal](../m5-lexical-candidate/runtime.json). The original Windows x64 executable has SHA-256 `82e3b496c059720fa1c40a09af7803778f4bb40f32fb459a1d799c822a217843`. The main and ROCm release archives have SHA-256 `7c941ae084569d298062d29f8139163a3187c76dbca0479c70d085e78fd8c7bb` and `f2284e7008ffd64eadb7a05ac4ca1a0de843d1e8d0c861aa0923ef855ca94615`. [Official binaries](https://github.com/ollama/ollama/releases/tag/v0.32.5)

In a research shell, start the dedicated runtime with the following settings. The environment helper sets the local model directory. The run uses a separate loopback port so an existing Ollama installation can continue serving other work.

~~~powershell
. ./scripts/research-env.ps1
$env:OLLAMA_HOST = '127.0.0.1:11438'
$env:OLLAMA_NO_CLOUD = '1'
$env:OLLAMA_MAX_LOADED_MODELS = '1'
$env:OLLAMA_NUM_PARALLEL = '1'
& (Join-Path $ResearchWorkspace.Root 'runtime/ollama-0.32.5-r1/ollama.exe') serve
~~~

In a second research shell, select a new output directory. Capture verifies the local model digests, precision, template, parameters and runtime. Retention and replay regenerate the cases from the development split.

~~~powershell
. ./scripts/research-env.ps1
$env:OLLAMA_BASE_URL = 'http://127.0.0.1:11438'
$run = Join-Path $env:XENO_RESEARCH_RESULTS ('r1-repeat-' + [guid]::NewGuid().ToString('N'))
$report = "$run-report"
$tsx = 'node_modules/tsx/dist/cli.mjs'
& $ResearchWorkspace.Node $tsx evaluation/src/decipherment/r1-capture.ts $run
& $ResearchWorkspace.Node $tsx evaluation/src/decipherment/r1-report.ts retain $run $report
& $ResearchWorkspace.Node $tsx evaluation/src/decipherment/r1-report.ts verify $report
~~~

To repeat the training audit, use the existing research Python environment and the frozen synthetic training fixture. The script verifies tokenizer files and reconstructs the exact supervised token IDs for every example without loading model weights.

~~~powershell
$python = Join-Path $ResearchWorkspace.Root 'runtime/training-cpu/Scripts/python.exe'
$training = Join-Path $ResearchWorkspace.Root 'data/training'
& $python -B research/adapter/audit_r1_targets.py $training (Join-Path $report 'training-audit.json')
~~~

## Interrupted capture

The first implementation passed a null format field in unconstrained requests. A wire-level test caught this after 185 recorded base-model calls. The complete schedule restarted from the first case under corrected transport at commit `54d3ab2`. The initial outputs are retained separately in `excluded-prefix.tar.gz` and are excluded from every result and decision. The archive contains its original manifest, preload record and raw records. Its SHA-256 is `8a3f96e996f9721fbeb19617eb4906860238717917779449c3245833451b24e9`. The partial run used 76,026 prompt tokens and 7,290 generated tokens in its recorded calls, 136.938 seconds of request time and 116.461 seconds of preloading. A request in flight at interruption has no completed billing or timing record.
