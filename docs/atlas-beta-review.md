# Atlas beta completion and engineering review

Author: Parusan Natheeswaran

Reviewed November 12, 2026. Database and worker lifecycle follow-up verified November 16. Final dependency review November 19.

The completed implementation covers the initial specialist-research cycle (M0–M6) and the local personal Atlas beta (L1–L9). It lives on `research/decipherment` in [PR #8](https://github.com/Parusann/Xenolinguist/pull/8). The published installer and website are separate releases. Remote sharing, a proven specialist model and a continuously available cloud service are later goals.

## What is strongest today

The project combines inspectable linguistic algorithms with real application engineering. Comparisons retain alignments, competing paths, distinct-concept support, counterexamples, held-out predictions and source identities. Model output remains a proposal. The service enforces private ownership in PostgreSQL, bounds background work, rejects stale workers and makes recoverable database/object snapshots. The desktop transfers only reviewed selections and keeps its credential outside the renderer.

Those mechanisms are more meaningful than a large reference count or a successful training command. They let a reviewer inspect how a result was produced and how the program behaves when evidence, permissions or infrastructure fail.

## Review corrections

| Finding | Resolution |
| --- | --- |
| Selecting restic's first `--latest 1` result could restore an older backup because each staging path forms a separate group | Select the latest validated timestamp across Atlas snapshots; verify two successive real snapshots and restore the newer one. |
| Browser decoding silently removed a UTF-8 byte-order mark | Preserve it during decoding; ignore it only for parsing. Browser acceptance compares original BOM/CRLF bytes, and JSON parsing retains the raw input. |
| Upload review hid the provenance metadata and a failed file replacement could leave the old selection active | Show source rights and observed grammar in the final review; clear the previous selection before decoding a replacement. |
| Dataset deletion wording omitted older snapshots | Explain that live deletion does not rewrite encrypted historical backups. Retention and restore-time deletion handling are explicit gates before third-party data. |
| Research and setup documents described milestones as pending and blurred branch availability | Record the completed null result, separate the Atlas baseline from the closed-bijection research task and identify the source-only branch. |
| Linux CI exposed a race between pool shutdown and forced deletion of the disposable database | Wait for server-side connections to drain, then drop only validated disposable databases without force. Handle idle-connection loss without a process crash or credential-bearing log. |
| Losing the worker's leadership connection could leave its status active, and a failed leadership query could retain a pool checkout | Mark the worker unavailable immediately, stop scheduling and abort computation; drain work and destroy the failed connection on shutdown. Verify failed startup and a terminated leader followed by a sequential restart against real PostgreSQL. |

## Verification boundaries

The [local review manifest](verification/l9-local-review.json) ties the source-check counts, lockfile identity, audit records and acceptance phases together.

- [Database and HTTP checks](verification/l9-leader-foundation.json): 32 phases covering accounts, forced RLS, immutable uploads, jobs, cleanup and desktop authorization, including recovery from a terminated idle connection without retaining tenant context, failed worker startup and lost leadership followed by restart.
- [Actual Electron entry](verification/l9-review-desktop.json): six phases covering approval, reviewed transfer, OS-protected credentials, proposal staging, restart and offline editing, rerun with Electron 42.11.18.
- [Browser review regression](verification/l9-review-browser.json): eleven phases and six automated WCAG A/AA audits, with zero page/CSP errors, including BOM/CRLF originals and invalid replacement files. Automated audits do not certify full accessibility. The separate November 6 demonstration retains its original recording and result.
- [Recovery and HDD measurements](atlas-recovery.md): populated two-account recovery plus separate primary snapshot restores; checksum/fingerprint equality, private access and saved-report replay. Performance uses one host, warm caches and declared small samples.
  The [November 16 follow-up](verification/l9-drain-recovery.json) passes all eight recovery phases with connection-draining teardown.
- The new [Atlas CI workflow](../.github/workflows/atlas.yml) checks database and browser behavior independently on Linux. Existing source and installed-Windows workflows remain separate gates. The PR checks identify results for the exact pushed revision.
- [Live website review](verification/l9-live-site-review.json): the published cinematic translation pauses and resumes advancing, the dictionary preserves meanings and unknown markers, and the 390-pixel mobile viewport has no horizontal overflow. No page errors or failed HTTP responses were observed. This checks the published site separately from the source-only Atlas beta.

The November 19 audit reports zero production entries and six moderate development entries in Electron packaging. TypeScript ESLint now uses a patched minimatch release. The dated review explains why the earlier CI audit temporarily reported five high production entries and identifies the two packaging copies the audit still flags. [Versions, audit records and remaining scope](dependency-review.md)

The [captioned demonstration](verification/l9-atlas-demo/atlas-demo.mp4) uses a licensed known-English control and insufficient unglossed evidence. It proves a usable workflow, not the decipherment of an unknown natural language.

## Research assessment

The frozen candidate did not improve the reserved lexical outcome: both base and adapter recovered 0/8 identifiable mappings and handled 16/24 uncertain items correctly. Both abstained throughout the study. The 96 training targets contain 24 identified answers, 24 ambiguity abstentions and 48 insufficient-evidence abstentions. That composition suggests a testable response-policy hypothesis; it does not establish why training failed. [Model card and retained evidence](decipherment-model-card.md)

Atlas's 550 correct emitted proposals across its 128-case controlled study validate a narrow synthetic substitution method. They do not measure natural-language reconstruction. The six-language reference set is deliberately small, with source licenses and missing mappings exposed. [Comparison method](atlas-comparison.md)

## What should happen next

1. **Completed December 8, 2026.** Both models retrieved all eight directly stated meanings with plain-text responses. Inference by elimination remained unreliable, and the training-balance criterion did not trigger. [R1 diagnosis and per-case results](r1-abstention.md)
2. **Completed December 9, 2026.** On 126 held-out related forms, alignment recovered three changed Chapacuran forms and 12 exact in total. Copying recovered 14 exact. Alignment also emitted 51 incorrect forms on unrelated controls. [R2 benchmark and replay](r2-reflex-benchmark.md)
3. **Completed December 9, 2026.** On 48 fresh related forms the fitted selector recovered one exact form and copying recovered two. Both available exact answers were copies. The selector emitted four unsupported proposals on 24 controls, exceeding the maximum of one. The candidate was retired. [R3 results and independent replay](r3-selector.md)
4. **Recovery checkpoint, December 12, 2026.** Two encrypted generations were verified on a separate physical disk. A fresh cluster restored all nineteen primary tables during a primary outage rehearsal. The remaining owner step is to safeguard the portable key separately and test the saved copy. [Recovery and rollback](atlas-recovery.md)
5. **R4 development check, December 12, 2026.** Across 127 Japonic queries, copying, lookup and full-budget alignment together offered 28 exact forms. A contextual substitution rule added eight candidates, all wrong. Retire that rule.
6. **R5 development check, December 20, 2026.** Choosing one more example recovered 24 of 127 exact forms, compared with 23 for a random choice and 25 for copying. The rule failed the copying comparison. On 98 of the 104 initial misses no individual choice could help. [R5 results and independent replay](r5-observation.md)
7. **R6 and R7 development checks, December 20, 2026.** The recurring insertion pilot added one incorrect answer. A second donor selected by calibration agreement improved copying from 25 to 34 correct on the 127 reused Japonic queries. [Development replay](../evaluation/src/transfer/development.ts)
8. **R8 independent validation, December 23, 2026.** On 118 Turkic and Tungusic queries, the chooser recovered 19 words and alternate alignment recovered 24. The selective rule answered 11 times with seven correct, missing the minimum coverage. Keep it outside Atlas. [Results, limits and replay](r8-transfer.md)
9. **R9 development check, December 23, 2026.** Requiring repeated evidence and stability retained 11 of 48 changes on the reused Japonic examples. Three were correct and eight were wrong. The same change could help one occurrence of a token and damage another.
10. **R10 development check, December 23, 2026.** The context rule changed none of 126 related words and made five unsupported changes on controls. Only three missed words could have been recovered by contrasting repeated tokens alone. Retire the rule. [Position study and replay](r10-position.md)
11. **R11 evidence review, December 23, 2026.** One recurring correspondence between Kariyarra and Ngarluma appeared in both directions on the same four pairs. The alignment filter omitted exceptions in each direction. [Method and evidence](atlas-comparison.md#reviewing-evidence-excluded-from-rule-fitting)
12. **R12 report inspection, December 23, 2026.** Existing Atlas reports now show the source words, exceptions and alternative alignments behind each rule or conflict. The saved comparison and exported bytes stay unchanged. [Review guide](atlas-guide.md#check-a-correspondence) · [Browser checks](verification/r12-atlas-browser.json)
13. **L10 personal use, December 24, 2026.** The median time from submission to export fell from 1,121 ms to 235 ms across ten sequential comparisons. Report history refreshes while an older result stays open. Portable restores clear comparison, publication and training permissions even when the evidence survives. A separate isolation test denied all 54 cross-account operations. [Measurements and limits](atlas-jobs.md#personal-use-on-december-24-2026) · [Restore rehearsal](atlas-recovery.md#consent-after-portable-recovery)
14. **Keep Atlas local for personal use.** Continue with reproducible evidence until the owner verifies a separately saved recovery key. Group enrollment and shared datasets are deferred.

These follow-ups are sequenced research and operational decisions. They are not hidden requirements for the reproducible-data personal beta, nor evidence that a general decipherment specialist already exists.
