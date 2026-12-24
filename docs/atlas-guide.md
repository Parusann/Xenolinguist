# Xenolinguist Atlas personal beta

Atlas is a private companion to the offline workbench. The service stores evidence on the configured research HDD, compares it with documented references and produces inspectable reports. The host computer must be on. No subscription or paid API is required. This development feature is separate from the published v1.1.0-rc.1 installer.

![The private language collection](screenshots/atlas-collection.png)

## Start locally

Use the existing HDD research checkout on `research/decipherment` with PowerShell 7.2 or newer. [PR #8](https://github.com/Parusann/Xenolinguist/pull/8) contains this source-only beta; the published installer does not include it. The environment script verifies the drive identity and keeps runtimes, builds, temporary files, caches, objects and PostgreSQL data on that drive. A new machine needs the [research workspace setup](research-workspace.md) before these commands.

~~~powershell
pwsh -NoProfile -File scripts/atlas-setup.ps1
pwsh -NoProfile -File scripts/atlas-start.ps1
~~~

Open `http://127.0.0.1:4318`. Create a personal account and use a password of at least twelve characters. The account lives on this local server. The launcher verifies migrations and reference digests and builds the service and interface before starting them. Existing database contents are preserved.

To stop gracefully, use `pwsh -NoProfile -File scripts/atlas-stop.ps1`. The API stops accepting requests, interrupts recoverable work and closes database pools before PostgreSQL stops.

## Upload and review evidence

Add a language with a title and type. A Glottocode is optional. Add an evidence version using a CSV or JSON wordlist, or a plain-text sample. Wordlists accept `id`, `form`, optional `meaning`, optional `transcription` and optional `annotations`. Transcriptions use explicitly space-separated segments. Plain text preserves one nonblank sample per line.

Supply the creator and usage rights. You may attach observed grammatical features with supporting examples or sources. Unverified hypotheses remain separate from observed grammar. The review screen previews parsed records before transferring the selected evidence. The server validates the same file independently.

![Evidence preview and transfer scope](screenshots/atlas-upload-review.png)

Each upload creates an immutable version. The original file remains downloadable with its original UTF-8 bytes. Choosing a previous version also opens that version's report history. Upload retry keys prevent duplicate versions after an uncertain response.

## Inspect a report

Run a comparison from the selected version. The durable queue reports queued, running, complete, cancelled or failed work. You can cancel active work. Interrupted attempts recover within their bounded lease/retry policy.

After a second comparison on the same evidence version, open **Report history**. The newest entry is marked **Latest**. You can read or export an older report while another runs. History updates in the background and keeps your selection. Choose **Latest** when you want to see the new result.

![A real evidence report from the licensed English reference exercise](screenshots/atlas-evidence-report.png)

Candidate cards show shared-concept coverage and fully explained anchors. The report keeps spelling resemblance, declared segment resemblance, supported substitution rules and observed grammar separate. Open the evidence, counterexamples and source details. Missing-form outputs remain conditional hypotheses, with held-out emission and correctness counts.

The English exercise deliberately compares known English with its own reference entries. It demonstrates the workflow and provenance, not unknown-language decipherment. Sparse and unglossed inputs produce an explicit insufficient-evidence report. Raw resemblance is never presented as an ancestry probability. See the [method and controlled study](atlas-comparison.md).

Download the JSON evidence report for reproducibility or desktop review. It includes the original-file digest, method version, reference digests, alignments, audit and next observations. The mobile layout retains the same evidence and export controls.

### Check a correspondence

Open **Correspondences & counterexamples** under a reference candidate. Choose a symbol or a phonetic segment. The arrow points from the reference to your form. The view uses the report’s original comparison method, including when you reopen a saved result.

The number of cited concepts measures how many meanings support the rule. The filters count **positions**. A word with two occurrences of a symbol contributes two positions, even when they tell different stories. Choose **Record IDs** to trace either occurrence to its source and uploaded record. Use **Next** to see more than five positions.

| Filter | What the evidence shows |
| --- | --- |
| Cited | The report used this pair as evidence for the rule. |
| Agrees | Every best alignment supports the output at this other position. |
| Ambiguous | Some equally good alignments support it and others give a different result. |
| Contradicts | No best alignment gives the proposed output at this position. |

In the [desktop example](screenshots/atlas-correspondences.png), three modified spellings support `e → a`. In `eye → ya`, the first `e` disappears while the last one agrees with the rule. In `tree → tra`, either `e` could have disappeared. Both positions are ambiguous. [Phone view](screenshots/atlas-mobile-correspondences.png) · [English reference and CC BY 4.0 attribution](../evaluation/fixtures/reference/wold-pilot/NOTICE.md)

**Conflicting symbols** have multiple outputs among the word pairs that qualified for rule fitting. Choose one to compare included and excluded examples directly. A supported rule can still have exceptions among pairs excluded by gaps or ties. Missing paired transcriptions are listed separately. Inspecting these examples leaves the downloaded report, ranking and hypotheses unchanged.

The [desktop connection guide](atlas-desktop.md) explains one-time browser approval, selected-evidence transfer and proposal review. A later browser verification adds device approval and revocation, with six automated accessibility audits. [Connection workflow record](verification/l8-atlas-browser.json)

![Mobile report layout](screenshots/atlas-mobile-report.png)

## Sources, deletion and recovery

The reference gallery contains the six-language WOLD vocabulary pilot and twelve WALS structural values. Missing data and ambiguous language mappings stay visible. Original citations, license notices and immutable source versions accompany the collection.

![Licensed reference languages and observations](screenshots/atlas-references.png)

Deleting a language immediately revokes its versions and reports. Physical files enter background cleanup. Existing encrypted backup snapshots can still contain the deleted evidence; deletion does not rewrite those snapshots, and this personal beta has no automatic snapshot-expiry policy. System & recovery shows worker availability, pending deletion and recovery status. Downloaded copies remain separate from the server. Uploads are private, cross-user sharing is unavailable in this beta, and model-training permission stays off.

Create and verify an encrypted snapshot with `pwsh -NoProfile -File scripts/atlas-backup.ps1`. Verify the latest snapshot again with `pwsh -NoProfile -File scripts/atlas-restore-check.ps1`. Both recover into a temporary database and preserve the live service. System & recovery reports the most recent verified restore, a stale record and a failed latest attempt separately. [Recovery procedure, measured performance and limits](atlas-recovery.md)

Recovery snapshots on the same HDD protect against some mistakes, but do not survive loss of that drive. Add an independent recovery copy and preserve a portable recovery key before using irreplaceable submissions. The current acceptance fixtures are reproducible. Cross-machine recovery and continuous availability are outside this personal beta.

## Verification

The [personal workload](atlas-jobs.md#personal-use-on-december-24-2026) checks ten sequential comparisons and reopens the first result. The [L10 browser run](verification/l10-browser.json) passed 14 scenarios including history selection during a worker restart on a 390-pixel viewport. Ten automated accessibility audits found zero violations. Manual accessibility assessment remains separate.

`cloud/src/verify-web.ts` exercises the compiled service and real worker against a disposable PostgreSQL database. The R12 run passed 13 browser phases, including a saved report with repeated letters, a conflicting segment and a missing transcription. It found no page or content security policy errors. Nine automated accessibility checks reported zero violations. Human accessibility review remains separate. [R12 browser results](verification/r12-atlas-browser.json) · [Database and access checks](verification/r12-atlas-database.json) · [Earlier beta verification](verification/l9-review-browser.json) · [Job verification](atlas-jobs.md)

The [91-second captioned demonstration](verification/l9-atlas-demo/atlas-demo.mp4) records this workflow against the real compiled service, PostgreSQL and bounded worker, using disposable licensed English evidence. [Transcript](verification/l9-atlas-demo/transcript.md) · [Recording manifest](verification/l9-atlas-demo/demo-manifest.json). Reproduce it with `node cloud/record-demo.mjs <output-directory-on-research-drive>` after loading the private Atlas test environment and setting `XENO_FFMPEG` to an existing FFmpeg executable. All recording output belongs on the research drive.

The interface bundles its own scripts, styles and fonts. Space Grotesk and JetBrains Mono retain their SIL Open Font License texts in the build. It requires no external font or analytics service.
