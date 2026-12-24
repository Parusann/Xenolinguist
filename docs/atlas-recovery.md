# HDD recovery and performance

Atlas keeps its database, raw files, private staging and local snapshots on the prepared research HDD. A separate NTFS disk can hold encrypted portable generations. A generation contains an independently encrypted copy of one exact snapshot, a later encrypted inventory of datasets still eligible for recovery, and a receipt with the two identifiers. Each generation has its own restic repository. Electricity and future storage purchases are unmeasured.

## Protect a second disk

Run the following from the checkout in PowerShell 7. The default destination is the dedicated Xenolinguist-Recovery folder on D:. Use `-Drive F` for another approved destination. The launcher checks disk numbers and rejects the primary disk, linked directories, an unhealthy volume and an existing folder without its Atlas marker.

~~~powershell
./scripts/atlas-start.ps1 -DatabaseOnly
./scripts/atlas-portable.ps1 -Action Export
./scripts/atlas-portable.ps1 -Action List
./scripts/atlas-portable.ps1 -Action ShowKey
~~~

Export creates a consistent local snapshot, verifies it, copies that exact snapshot with a separate key, reads the entire second repository and verifies a full restore before publishing the generation. A failed copy stays under a unique partial name. Prior generations are preserved. The doctor and Atlas System & recovery page report the last verified portable copy when its receipt and repository are available. Run a fresh verification to check the payload again.

**Store the 64-character key separately.** The first export generates it and protects the working copy with Windows DPAPI. ShowKey opens a masked local window. Save the key in a password manager or on paper away from both disks. Record the latest inventory ID from the export receipt independently and refresh that record after every successful export. A new Windows profile requires the portable key. Keep the original local repository password private.

## Rehearse a primary outage

Schedule downtime before stopping an active service. The drill requires free loopback ports 4318 and 5438. It initializes a temporary PostgreSQL cluster and fresh credentials, provisions the same limited roles as the launcher, verifies the selected generation, then shuts down and removes its own cluster. The origin database stays offline. Use the exact generation name from List and the current inventory ID recorded separately.

~~~powershell
./scripts/atlas-stop.ps1
$generation = Read-Host 'Generation name'
$inventory = Read-Host 'Current inventory ID'
./scripts/atlas-portable.ps1 -Action Drill -Generation $generation -CurrentInventory $inventory -PromptForKey
~~~

An ordinary `-Action Verify` uses the running database service for a temporary restore. A drill without `-PromptForKey` uses the local protected key if available. Successful recovery with a saved key still requires the owner to check the separately stored key.

## Replacement and rollback

1. Prepare a fresh research workspace and checkout with the matching runtime and locked dependencies. Run `scripts/atlas-setup.ps1` and `scripts/atlas-start.ps1 -DatabaseOnly` to create fresh Windows-protected credentials and database roles. Keep the API stopped. Have the replacement administrator grant the recovery operator access to the copied encrypted directory if the previous Windows account owned it.
2. Use the independent current inventory receipt, including when selecting an older generation. A new host cannot infer whether a later deletion occurred after the available inventory. Reconcile outstanding deletion requests from the operator record before reopening. If that information is missing, keep the recovered data offline.
3. Run the command below. The restore verifies the database and objects, replays saved reports, invalidates sessions, verification tokens and desktop authorizations, and removes datasets absent from the current inventory. It also turns off comparison, publication and training permissions on retained datasets. It drains object cleanup before returning the isolated database name and objects directory. The original dump and pre-reconciliation manifest are removed from the retained directory.

~~~powershell
./scripts/atlas-portable.ps1 -Action RecoverOffline -Generation $generation -CurrentInventory $inventory -PromptForKey
~~~

4. Review the retained database and objects as a pair while offline. For a replacement installation, take the API and worker offline, close database connections and preserve the existing database and object directory under unused rollback names. From the maintenance database rename the verified database to `xenolinguist_atlas` and place its verified objects directory at `data/atlas/objects` on the same volume. Recheck ownership and source rights, then start Atlas and verify an owner sign-in, original download, report and denial to a second owner. Reauthorize desktop connections individually. The operator controls this cutover.
5. On failure keep traffic closed. Preserve the failed pair for inspection, reverse both renames to the prior matched pair and verify it before resuming. A failed rehearsal never promotes a database. Record the restoration date, generation and inventory IDs, remaining deletions and verification results privately.

Create a new export after each deletion and before relying on new work. Review backups weekly. Retain at least the two newest independently verified generations during the pilot. Review older copies, including local snapshots, against the agreed deletion schedule. Retire an entire superseded portable generation only after explicit approval and a successful replacement drill. Local restic snapshots require their own reviewed forget and prune procedure. No automatic deletion runs. Separate disks in one enclosure can share a physical failure.

The Atlas CI workflow transfers only disposable examples between separate runners. Its reproducible fixture key is public by design. The first job retires the source database. The second uses new roles and authentication credentials and checks both generations, two account sign-ins, cross-account denial, immutable file bytes, report replay, withdrawal of an older dataset and rejection of damaged input. [Workflow](../.github/workflows/atlas.yml) · [Rehearsal](../cloud/src/verify-portable.ts)

## Create and verify a snapshot

~~~powershell
pwsh -NoProfile -File scripts/atlas-backup.ps1
pwsh -NoProfile -File scripts/atlas-restore-check.ps1
pwsh -NoProfile -File scripts/atlas-doctor.ps1
~~~

The first command creates an encrypted restic snapshot and immediately verifies a complete restore. The second verifies the latest snapshot again. An exact 64-character snapshot ID can be supplied with `-Snapshot`. Both restore into a generated temporary database. They preserve the live database and objects.

Latest selection compares validated timestamps across all Atlas-tagged snapshots. Each backup uses a distinct staging path, so restic's per-host/per-path `--latest 1` result is not a single global latest snapshot. A two-snapshot regression verifies selection and restores the newer snapshot.

The setup script pins PostgreSQL 17.11 and restic 0.19.1, verifies the download checksums and restricts data, configuration, staging and cache directories to the current Windows account. DPAPI protects the repository password in the private configuration. Child processes receive required credentials through their environment. Credentials are excluded from command arguments and result records.

## Keep rows and files consistent

1. Acquire the exclusive object-publication lock before opening the database snapshot. This order matters. A snapshot opened while waiting for garbage collection could retain a row whose file was already deleted.
2. Open a repeatable-read transaction and export its PostgreSQL snapshot. `pg_dump` uses that exact snapshot. Object metadata and table fingerprints are read within it.
3. Verify each referenced original file and copy it to private staging. Upload publication and physical cleanup wait on the publication lock. Ordinary database reads can continue.
4. Seal a manifest containing database-dump SHA-256, object identities, byte counts and deterministic per-table fingerprints. Close the snapshot and release the publication lock.
5. Encrypt the sealed staging directory into restic. Retire staging only after restic returns an identifiable snapshot.
6. Read-check the repository and restore the selected subtree to a new HDD directory. Verify every file and the exact object inventory.
7. Restore the dump into a fresh database with the limited roles, database access rules and schema search paths. Verify all table fingerprints, forced RLS, owner scopes and up to ten complete saved comparison reports by deterministic replay.
8. Record a successful restore only after all checks pass. A failed attempt retains the previous successful snapshot identity and verification date.

Backups reserve 20 GiB plus their estimated staging needs before copying. The database dump is hashed as a stream. Files remain bounded to 5 MiB. Recovery paths reject links and escapes from the configured HDD. Temporary-database deletion checks its generated namespace. [PostgreSQL snapshots](https://www.postgresql.org/docs/17/app-pgdump.html) · [restic restore behavior](https://restic.readthedocs.io/en/stable/050_restore.html) · [Implementation](../cloud/src/backup.ts)

## Actual recovery results

The [recovery verification](verification/l9-atlas-recovery-performance.json) created two signed accounts, two private datasets and a completed report. It recovered nineteen tables and two raw objects. Both passwords signed in to the recovered service. Original bytes and the report matched, cross-account resources returned unavailable, every table fingerprint matched and the saved comparison replayed.

The test also rejected an incorrect repository password, blocked a changed primary byte from entering a new snapshot and exercised upload rollback under injected zero free space and a missing storage path. Zero free space was a controlled fault injection. The drive was not physically filled, unplugged or powered off.

The [normal backup command](verification/l9-atlas-primary-backup.json) separately restored the primary database, which intentionally contained no personal accounts or submissions. It recovered nineteen tables. A [second verification](verification/l9-atlas-primary-restore.json) restored that same encrypted snapshot again. Those empty-primary checks complement the populated two-account test.

The November tests exercised a new database in the existing cluster and Windows profile. The December 12 portable drill restored all nineteen primary tables from a separate physical disk into a fresh cluster with the original cluster offline. The primary had zero accounts and zero raw objects. The populated Windows rehearsal used disposable accounts and removed its source database before recovery. The older restore discarded one withdrawn dataset and retained two versions and one replayable report. The disk drill used the protected local copy of the portable key.

## Consent after portable recovery

The inventory establishes which datasets and owners may survive. It cannot establish whether permissions recorded in an old backup are still current. After checking the unmodified backup and reconciling deletions, the [portable restore](../cloud/src/portable-recovery.ts) clears all three permission flags on every retained row and verifies that none remain enabled. The result field `reconciliation.disabledConsents` counts changed dataset rows. Previously disabled rows keep their original timestamp. This operation runs only inside the isolated recovery database. The source and encrypted generations stay unchanged.

The [disposable rehearsal](../cloud/src/verify-portable.ts) created a snapshot with all three flags enabled on one dataset, withdrew them while keeping its two versions, deleted a different dataset and made a second snapshot. It retired the source before restoring each generation against the current inventory. The older restore disabled one row and removed the deleted dataset. The newer restore required neither change. In both cases the checker inspected permissions before sign-in, reopened the original files and saved report as their owner, and verified the other account could access none of them. [Local rehearsal](verification/l10-portable.json)

The flags are dormant in the personal beta. This exercise simulates historical permissions directly in the test database. It does not enable cross-account sharing or verify custody of a personal recovery key.

## Measured local performance

| Workload | Samples | p50 | p95 |
| --- | ---: | ---: | ---: |
| Warm authenticated dataset list/detail | 100, after 10 warmups | 1.50 ms | 1.97 ms |
| Queued comparison, 5,000 rows | 10 | 1.11 s | 1.23 s |
| Computation within those reports | 10 | 73.66 ms | 75.80 ms |

The bounded workload used 96-grapheme forms, eight anchored concepts and six reference languages. End-to-end timing includes queue scheduling and 100 ms polling resolution. Both initial targets passed: cached metadata below 500 ms p95 and the declared comparison below 60 seconds. The verifier's maximum resident set was 507,568 KiB, including its API and client code. PostgreSQL and restic child processes are excluded.

The [normal stop/start measurement](verification/l9-atlas-launcher.json) took 16.59 seconds, including graceful stop, database startup, migration, source verification and the production build. Filesystem caches were not flushed. These measurements use one Ryzen 9 7900 Windows host with 24 logical CPUs and approximately 31.14 GiB available system memory. They are local development measurements, with small job samples, rather than a multi-user service guarantee or a physical cold-disk benchmark.

The November 12 review [reran the populated recovery and workload](verification/l9-review-recovery.json), including the two-snapshot latest-selection regression. All eight phases passed. Warm metadata p95 was 5.56 ms and the same declared job p95 was 1.35 seconds. Both remain below the initial targets; the earlier table is retained as its original run, not substituted for the new measurement.

The first unrestricted full regression run produced eight archive/experiment timeouts during competing HDD access. Workspace-specific test concurrency is now one worker, while the original test deadlines remain intact. Normal CI retains its existing worker policy. This avoids treating a heavily parallel test harness as a product correctness failure.
