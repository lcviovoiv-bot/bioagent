# Funding isolation Go v6.1 Tianhe validation

## Tested source and integrity

- Frozen snapshot: `D:\BioAgent-funding-isolation-20261102-v6.1` (snapshot has no `.git`; checkpoint controls exact source identity).
- Checkpoint manifest: `funding-isolation-v6.1-checkpoint.json`; SHA-256 `8429f178ed125fdebc509c4306c642624e80add991fce7f819259427016cd4c8`.
- Manifest says 65 files and baseline `sourceCommit=0853f6247ad1c2e16dec6ea2d8e36f2468796ed1`. All 65 hashes matched before compile, before submission, and after the job. See `source-hash-before.txt` and `source-hash-after.txt`.
- No source, test, snapshot, lockfile, dependency, or other repository file was changed. No production/shared database was used and no paid resource was added.

## Compile commands

Toolchain: `E:\ResDomain\_tools\go\bin\go.exe`, Go 1.27.3 windows/amd64. Compiles used `GOOS=linux`, `GOARCH=arm64`, `CGO_ENABLED=0`, `GOTOOLCHAIN=local`, from `D:\BioAgent-funding-isolation-20261102-v6.1\control`:

```powershell
go test -vet=off -c -o E:\ResDomain\outputs\funding-isolation-postgres-v6.1-tianhe-20261102\funding.test ./internal/funding
go test -vet=off -c -o E:\ResDomain\outputs\funding-isolation-postgres-v6.1-tianhe-20261102\billing.test ./internal/billing
go test -vet=off -c -o E:\ResDomain\outputs\funding-isolation-postgres-v6.1-tianhe-20261102\jobs.test ./internal/jobs
go test -vet=off -c -o E:\ResDomain\outputs\funding-isolation-postgres-v6.1-tianhe-20261102\auth.test ./internal/auth
go test -vet=off -c -o E:\ResDomain\outputs\funding-isolation-postgres-v6.1-tianhe-20261102\catalog.test ./internal/catalog
go test -vet=off -c -o E:\ResDomain\outputs\funding-isolation-postgres-v6.1-tianhe-20261102\testpgconfig.test ./internal/testpgconfig
```

All six corrected compile commands exited 0. The first funding compile command was launched from `E:\ResDomain`, outside the snapshot module, and failed with `go: go.mod file not found in current directory or any parent directory`; this first failure is preserved in `first-funding-compile-error.log`. Re-running from the frozen snapshot's `control` directory succeeded. No test failure was retried.

## Tianhe Slurm job

- Job `7282970`, account/partition/QOS `trial` / `ft_test` / `normal`; node `cn6167`; Slurm state `COMPLETED`, exit `0:0`, elapsed `00:00:45`.
- Runtime: aarch64, account-owned PostgreSQL 16.4. One 1-CPU job created its own cluster at `/tmp/funding-isolation-v6.1-7282970/data`, system identifier `7703558625484626273`, loopback port `57970`.
- Ambient PG-prefixed environment was recorded by name and set/empty status only, then unset. `pg-ambient-7282970.txt` records no nonempty ambient PG variables and `PG_UNSET_CHECK=PASS`.
- Before creating either test database or running any test DDL, a read-only probe compared cluster system ID, canonical absolute PGDATA, server/client addresses, port, database, and user. It returned `IDENTITY_VERIFY=PASS`, `127.0.0.1` for both addresses, port `57970`, database/user `postgres`. The only listener was `127.0.0.1:57970`.
- The three URLs were literal loopback, job-specific database and port, user `postgres`, and only `sslmode=disable`:
  - `BIOAGENT_FUNDING_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:57970/bioagent_funding_test_7282970?sslmode=disable`
  - `BIOGENIUS_GO_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:57970/bioagent_wb4r_7282970?sslmode=disable`
  - `WB4R_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:57970/bioagent_wb4r_7282970?sslmode=disable`
- All six test process summaries report `PG_NONEMPTY=<none>`, exact matches for `BIOAGENT_ISOLATED_PG_CLUSTER=1`, both identity variables sourced from this job's `pg_controldata` and absolute PGDATA, and all three URLs.
- The full binaries ran sequentially with `-test.v -test.timeout=10m`; all six exited 0. Counts below are top-level test functions and nested subtests from verbose logs:

| Package | Top-level pass | Subtest pass | Fail | Skip | Exit |
|---|---:|---:|---:|---:|---:|
| `testpgconfig` | 6 | 28 | 0 | 0 | 0 |
| `funding` | 15 | 45 | 0 | 0 | 0 |
| `billing` | 30 | 0 | 0 | 0 | 0 |
| `jobs` | 12 | 0 | 0 | 0 | 0 |
| `auth` | 1 | 0 | 0 | 0 | 0 |
| `catalog` | 1 | 0 | 0 | 0 | 0 |
| **Total** | **65** | **73** | **0** | **0** | **0** |

This covers the previous 61 top-level tests plus the v6.1 additions and catalog package. The funding real-Postgres integration test passed its constructor-created `fi_never_` proof, independent Go/PostgreSQL estimator vectors (including the large float8/overflow vector), and all six pending-reference cases: READ COMMITTED and REPEATABLE READ crossed with bill, admission, and ledger references. Each case passed the test's requirement to observe the outsider PID as an ungranted advisory waiter in `pg_catalog.pg_locks`, commit the proof constructor, and then receive a live-context PostgreSQL error with SQLSTATE `P0001` and exact message `funding_job_reference_denied`. The test rejects timeout, cancellation, disconnect, permission, serialization, and wrong-guard errors; none were accepted as success. All six nested cases have individual PASS lines in `funding-test-7282970.log`.

## Cleanup and artifacts

`cleanup-7282970.log` records `PG_STOP_EXIT=0` and `RUN_ROOT_REMOVED=/tmp/funding-isolation-v6.1-7282970`. The disposable database was dropped, PostgreSQL stopped, and node-local cluster directory removed. Full test logs, PostgreSQL startup/server/shutdown logs, listener, process environment summaries, read-only identity probe, runtime, `pg_controldata`, upload hashes, Slurm stdout and status are retained under this directory.

- Uploaded binary/script hashes matched `upload-sha256.txt`; job and env gate both passed `bash -n`.
- `job.sh` SHA-256: `d77cf8fe33774b00b63901f955f36df49b3b8cf21460b5acc2d96eba60489c05`.
- `envgate.sh` SHA-256: `f2258a26af6adaf91032e68bfc43aa9de10c00cf9fa3e06577f807e67d169235`.
- This is validation evidence for the frozen snapshot, not a push or claim about unrelated end-to-end behavior.
