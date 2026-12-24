# Durable Atlas comparisons

The local service owns one PostgreSQL-backed comparison queue. Requests use owner-scoped retry keys. An account may retain 1,000 jobs and have at most 100 queued or running jobs. Completed reports are bounded to 4 MiB. Deleting a dataset removes its job history.

The worker uses a session advisory lock for leadership and an atomic `FOR UPDATE SKIP LOCKED` claim. Each attempt gets a new UUID token and a 90-second lease. A heartbeat renews an unexpired running lease every ten seconds. Expired work can be reclaimed, with a maximum of three attempts. Ordinary computation errors become explicit terminal failures. A service interruption leaves the leased record recoverable after expiry.

Computation runs in a separate thread with a 256 MiB old-generation heap limit and a 60-second external deadline. The alignment engine also enforces its own cell and unit limits. The application remains responsive while the comparison runs. A timeout terminates the compute thread. These heap limits are not a claim about total process or operating-system memory.

Before publication the worker rechecks ownership, the current immutable version, raw-object integrity and reference digests. Its final write requires the same live token and running status. Cancelling a queued or running job clears the token. Deleting the input cascades to its jobs. A stale or cancelled attempt cannot overwrite another attempt or disclose a report. Comparisons currently use the submitting owner's data and licensed public references. Cross-account sharing remains a later release.

Uploads and physical object deletion hold a shared publication lock. Backups and orphan scans can take its exclusive counterpart. Deferred cleanup removes deleted files before retiring their database metadata, making a retry safe after uncertain commits. Old partial or unreferenced files get a minimum one-hour grace period. An exclusive scan cannot mistake an uncommitted upload for an orphan. Recent files and referenced objects are retained.

The [PostgreSQL and HTTP verification](verification/l6-atlas-jobs.json) uses a fresh disposable database and reproducible files on the configured HDD. It checks account isolation, idempotent submission, competing claims, expiry recovery, stale-token rejection, external timeout, cancellation, deleted input, attempt exhaustion, blocked orphan scans and repeated physical cleanup. Lease expiry is advanced in the disposable database to simulate an interrupted claim. It does not claim to have measured a 90-second wait or a physical power failure.

The signed-in status endpoint reports worker availability, current activity, its last error code and pending physical deletions. Errors do not include uploaded content or connection credentials. An unavailable worker leaves jobs durable for the next successful startup.

## Scheduling private comparisons

The [submission route](../cloud/src/app.ts) wakes the local worker after the database commits a queued job. Notifications during a poll are remembered until its cleanup finishes. The [worker](../cloud/src/worker/runner.ts) yields between jobs and checks for more work immediately. It still waits one second after finding an empty queue or encountering a polling error. A notification can interrupt an idle wait. A failed poll keeps its retry delay. PostgreSQL remains the source of truth for ownership, attempts, cancellation and work submitted while the worker is offline.

Eight [scheduler tests](../evaluation/src/atlas/scheduling.test.ts) use a controlled clock to check wakeups, non-overlapping work, cleanup, retry delays and shutdown. The [workload check](../cloud/src/verify-workload.ts) exercises the compiled service and a fresh disposable PostgreSQL database. It pauses only the worker, queues three jobs, cancels one, removes another job’s dataset and restarts the worker. Only the surviving job can produce a report.

## Personal use on December 24, 2026

The [personal workload](../cloud/src/verify-workload.ts) uses one account and a single 5,000-row version. It submits one comparison at a time, retrieves the exported report and checks its input digest, version and entry IDs before starting the next. It reopens the first report after all ten comparisons. The input repeats synthetic 96-grapheme forms across eight meanings from the [English reference](../evaluation/fixtures/reference/wold-pilot/NOTICE.md).

| One owner, ten consecutive comparisons | [Original worker](verification/l10-personal-before.json) | [Updated worker](verification/l10-personal.json) | [Repeat](verification/l10-personal-repeat.json) |
| --- | ---: | ---: | ---: |
| Median queue wait | 939.07 ms | 2.02 ms | 1.46 ms |
| Median claim to completion | 133.11 ms | 132.14 ms | 134.63 ms |
| Median submission to export | 1,121.06 ms | 235.38 ms | 235.65 ms |
| Slowest submission to export | 1,229.67 ms | 246.54 ms | 250.49 ms |

These measurements use the same HTTP client with 100 ms polling on one Windows machine. They exclude browser rendering and upload time. The [browser](../cloud/web/src/Dataset.tsx) checks a newly queued comparison after 100 ms and gradually increases the interval to one second for longer jobs. Report history continues to update while an older report is open. In a disposable Atlas test environment with the compiled service, run `node --import tsx cloud/src/verify-workload.ts --personal` from the repository root.

## Three-account workload on December 24, 2026

Each account uploaded 5,000 synthetic 96-grapheme forms using eight meanings from the [English reference](../evaluation/fixtures/reference/wold-pilot/NOTICE.md). Four rounds of concurrent submissions produced 12 jobs for six reference languages. All three owners reused the same key per round. Each received four distinct reports with its own input digest, version and entry identifiers. Retrying the first submission returned the same job for that owner. All 54 checks across six ordered pairs of users returned HTTP 404 for another owner’s data or operations.

| Local Windows measurement | [Original worker](verification/l10-workload-before.json) | [Updated worker](verification/l10-workload.json) | [Repeat](verification/l10-workload-repeat.json) |
| --- | ---: | ---: | ---: |
| First submission through last export | 13.81 s | 1.78 s | 1.79 s |
| First job waiting for a claim | 957.65 ms | 2.98 ms | 1.33 ms |
| Median wait for a claim | 6,669.82 ms | 752.85 ms | 761.71 ms |
| Median time from claim to completion | 133.26 ms | 133.35 ms | 130.97 ms |
| Median gap between jobs | 1,009.63 ms | 10.66 ms | 9.53 ms |

The original run used the worker at [6e3dff6](https://github.com/Parusann/Xenolinguist/commit/6e3dff65f83ba109f03c8d96d01a2d855aacb601). The change removed time spent waiting between jobs. The comparison method and single-worker limit stayed the same.

The test records insert, claim and completion timestamps with a trigger confined to the disposable database. End-to-end times include local HTTP polling at 100 ms intervals and report retrieval. They exclude setup, uploads, the restart exercise and the subsequent isolation checks. The JSON records include per-account upload times, job order, process CPU during the burst, peak process memory and database and object sizes. The verifier, HTTP client, application and worker threads share a process. PostgreSQL runs separately. With 12 observations, the reported nearest-rank p95 is the maximum. These short loopback runs do not establish capacity under sustained use, unequal workloads or remote access.

The [Atlas workflow](../.github/workflows/atlas.yml) runs the workload after the browser check. In a disposable Atlas test environment with the compiled service, run `node --import tsx cloud/src/verify-workload.ts` from the repository root. Timing varies by host. CI checks completion, report identity and access isolation without requiring the times above.
