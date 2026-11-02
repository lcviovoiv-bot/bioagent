# Funding isolation v5 Tianhe validation

## Tested source identity

- Frozen source: `D:\BioAgent-funding-isolation-20261102-v5` (no `.git`; manifest is the tested source identity).
- Checkpoint manifest SHA-256: `3c9a48068d7c5aa560243673e3d9fef6834363dcc416bf62f2bd2abfca2be4d0`.
- Manifest baseline `sourceCommit`: `0853f6247ad1c2e16dec6ea2d8e36f2468796ed1`.
- The 62 manifest-listed files matched before compile, immediately before submit, and after the run; 0 mismatches.
- No frozen source, tests, snapshots, lockfiles, dependencies, or repository files were modified. All outputs are in this directory.

## Compile

Toolchain: `E:\ResDomain\_tools\go\bin\go.exe`, Go `1.27.3 windows/amd64`, with `GOOS=linux`, `GOARCH=arm64`, `CGO_ENABLED=0`, `GOTOOLCHAIN=local`.

From `D:\BioAgent-funding-isolation-20261102-v5\control`, five compile-only commands ran and all exited 0:

```powershell
go test -vet=off -c -o E:\ResDomain\outputs\funding-isolation-postgres-v5-tianhe-20261102\funding.test ./internal/funding
go test -vet=off -c -o E:\ResDomain\outputs\funding-isolation-postgres-v5-tianhe-20261102\billing.test ./internal/billing
go test -vet=off -c -o E:\ResDomain\outputs\funding-isolation-postgres-v5-tianhe-20261102\jobs.test ./internal/jobs
go test -vet=off -c -o E:\ResDomain\outputs\funding-isolation-postgres-v5-tianhe-20261102\auth.test ./internal/auth
go test -vet=off -c -o E:\ResDomain\outputs\funding-isolation-postgres-v5-tianhe-20261102\testpgconfig.test ./internal/testpgconfig
```

See `compile-*.log` for exit codes and binary hashes.

## Tianhe job 7282865

- Existing alias `tianhe`; Slurm `trial` / `ft_test` / `normal`; requested 1 node, 1 task, 1 CPU, 4 GiB, 30 minutes. Slurm reported `FAILED`, exit `92:0`, elapsed `00:00:02`; no test binary ran.
- Node `cn6167`, PostgreSQL `16.4`, `aarch64`; PG binaries from `~/v41-validation/WB4S/pg`.
- Every nonempty ambient PG-prefixed environment variable was recorded by name only, then unset. `results/pg-ambient-7282865.txt` records `PG_NONEMPTY_AMBIENT=<none>` and `PG_UNSET_CHECK=PASS`; values were never written.
- The job initialized its own node-local PGDATA at `/tmp/funding-isolation-v5-7282865/data`. `pg_controldata` supplied system identifier `7703533616905549157`; this identifier was not derived from the candidate URL. Both values were exported as `BIOAGENT_TEST_PG_SYSTEM_IDENTIFIER` and `BIOAGENT_TEST_PG_DATA_DIRECTORY`.
- The preserved listener snapshot contains exactly `127.0.0.1:57865`. Postmaster command/status, `pg_controldata`, startup, and shutdown evidence are in `results/`.
- Before creating either test database or running fixture DDL, a read-only query checked system ID, data directory, server/client address, port, database, and user. System ID, data directory, port, database, and user matched. PostgreSQL 16 returned the inet text forms `127.0.0.1/32` for both server and client addresses, while the runner expected `127.0.0.1`; the fail-closed comparison stopped the job before `createdb` and before any test.

Actual identity evidence:

```text
EXPECTED=7703533616905549157|/tmp/funding-isolation-v5-7282865/data|127.0.0.1|57865|postgres|postgres|127.0.0.1
ACTUAL=7703533616905549157|/tmp/funding-isolation-v5-7282865/data|127.0.0.1/32|57865|postgres|postgres|127.0.0.1/32
```

The tested source's `internal/testpgconfig/identity.go` scans `inet_server_addr()::text` into `host` and passes it to `net.ParseIP(host)` (`identity.go:24-34`). The observed CIDR text is not a bare IP, so this deserves source-side review before a rerun; no source fix was made here. No package test or DDL result is claimed from this job.

Cleanup evidence: `results/cleanup-7282865.log` records `PG_STOP_EXIT=0` and `RUN_ROOT_REMOVED=/tmp/funding-isolation-v5-7282865`. PostgreSQL logs show only the runner's read-only connection to the local `postgres` database before shutdown. No production or shared database was configured or contacted.

## Artifacts

- `job.sh` SHA-256: `a80b2fd9193d595afcbdf974543d16335ba5c720053ad16df161cc29dfa4f77a`.
- `envgate.sh` SHA-256: `f2258a26af6adaf91032e68bfc43aa9de10c00cf9fa3e06577f807e67d169235`.
- Remote script and binary hashes matched local hashes; `bash -n job.sh` and `bash -n envgate.sh` passed.
- `results/` holds Slurm accounting/details, identity and listener records, ambient-variable names/status, PostgreSQL logs, and cleanup evidence. Test-process environment summaries are absent because the fail-closed preflight correctly prevented test processes from starting.