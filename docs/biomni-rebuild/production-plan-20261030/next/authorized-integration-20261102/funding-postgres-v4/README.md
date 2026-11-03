# Funding isolation v4 Tianhe validation

## Tested source identity

- Frozen source: `D:\BioAgent-funding-isolation-20261102-v4` (not a Git checkout; `.git` absent).
- Manifest SHA-256: `d519d2d518b9af5f87deb68bb68635e8705eac9d3ea87f0b25f23a1f096cfd39`.
- Manifest sourceCommit: `0853f6247ad1c2e16dec6ea2d8e36f2468796ed1` (baseline identity only; snapshot has no Git revision/diff).
- Manifest source files checked before and after validation: 59/59 SHA-256 matched, 0 mismatches.
- No source, tests, snapshots, lockfiles, dependencies, or repository files were changed by this validation. All generated evidence is in this output directory.

## Compile commands

Toolchain: `E:\ResDomain\_tools\go\bin\go.exe`, Go `1.27.3 windows/amd64`; `GOOS=linux`, `GOARCH=arm64`, `CGO_ENABLED=0`, `GOTOOLCHAIN=local`.

Commands run from `D:\BioAgent-funding-isolation-20261102-v4\control`; outputs went to this report directory:

```powershell
go test -vet=off -c -o E:\ResDomain\outputs\funding-isolation-postgres-v4-tianhe-20261102\funding.test ./internal/funding
go test -vet=off -c -o E:\ResDomain\outputs\funding-isolation-postgres-v4-tianhe-20261102\billing.test ./internal/billing
go test -vet=off -c -o E:\ResDomain\outputs\funding-isolation-postgres-v4-tianhe-20261102\jobs.test ./internal/jobs
go test -vet=off -c -o E:\ResDomain\outputs\funding-isolation-postgres-v4-tianhe-20261102\auth.test ./internal/auth
```

All four compile commands exited 0. See `compile-*.log` for exact output artifact paths and SHA-256 values.

## Tianhe execution

- Existing SSH alias: `tianhe`; Slurm account/partition/QOS: `trial` / `ft_test` / `normal`.
- Compute node reported in Slurm: `cn6167`; PostgreSQL `16.4`, `aarch64`; account-owned binary path `~/v41-validation/WB4S/pg`.
- Executed job: `7282849`; submitted for 1 node, 1 task, 1 CPU, 4 GiB, 30 minutes. `scontrol` confirms node `cn6167`; `sacct` reported 64 allocated CPUs for that node and `FAILED`, exit `1:0`, elapsed `00:00:34` because the jobs test suite failed.
- Preliminary job `7282848` did not execute tests: Slurm `JobLaunchFailure`, exit `0:53`, elapsed 0. Its requested `results/` directory had not been created. After creating the dedicated directory and verifying remote SHA values, job `7282849` ran.
- The job initialized its PostgreSQL cluster under `/tmp/funding-isolation-v4-7282849` and bound port `57849` to `127.0.0.1`. Its log recorded PG16.4 and the exact runtime URLs (no credentials):
  - `BIOAGENT_FUNDING_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:57849/bioagent_funding_test_7282849?sslmode=disable`
  - `BIOGENIUS_GO_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:57849/bioagent_wb4r_7282849?sslmode=disable`
  - `WB4R_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:57849/bioagent_wb4r_7282849?sslmode=disable`
  - `BIOAGENT_ISOLATED_PG_CLUSTER=1` was set for each executable. Billing/jobs/auth ran their complete test binaries, not restricted regexes.
- No production/shared DB URL was configured by the job script. No production service or additional resource was used.

Submission command (from `~/funding-isolation-v4-d519d2d518b9`):

```bash
sbatch --parsable --output="$HOME/funding-isolation-v4-d519d2d518b9/results/slurm-%j.out" --error="$HOME/funding-isolation-v4-d519d2d518b9/results/slurm-%j.err" job.sh
```

The exact job script is `job.sh` (SHA-256 `5a49460f17aac1f79d2bc72ad08b883a73b3ae007daad8360cb737b2f4d636b9`). Remote hashes of `job.sh` and all four ARM64 test binaries matched local hashes before submission. Runtime commands and cleanup logic are visible in that script.

## Results

| Suite | Exit | PASS lines | FAIL lines | SKIP lines | Outcome |
|---|---:|---:|---:|---:|---|
| funding | 0 | 12 | 0 | 0 | PASS |
| billing | 0 | 30 | 0 | 0 | PASS |
| jobs | 1 | 11 | 1 | 0 | FAIL |
| auth | 0 | 1 | 0 | 0 | PASS |

The jobs suite failure excerpt is in `jobs-test-7282849.log`:

```text
=== RUN   TestInsufficientBalanceNoSubmit
    job_test.go:268: expected failed job row
--- FAIL: TestInsufficientBalanceNoSubmit (0.34s)
```

All executed database integration tests used the disposable node-local cluster. No tests were skipped. Full logs, PostgreSQL logs, Slurm stdout/stderr, runtime metadata, and cleanup evidence are under `results/`.

Cleanup evidence: `PG_STOP_EXIT=0` and `RUN_ROOT_REMOVED=/tmp/funding-isolation-v4-7282849` in `results/cleanup-7282849.log`.

## Security verification limitation

A post-run request to inspect the live test process environment and sockets through `srun --jobid=7282849 --overlap` returned `Slurm job 7282849 has expired`; the job had already ended. Therefore this run does not provide direct runtime evidence for inherited `PGHOST`, `PGPORT`, `PGSERVICE*`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`, or other PG* overrides, nor a live `pg_stat_activity`/socket capture. The job script itself exports only the explicit loopback URLs above and `BIOAGENT_ISOLATED_PG_CLUSTER=1`, but it does not explicitly unset inherited PG* variables. Treat the direct effective-configuration audit as unverified. The v4 test fixture also does not reject every possible URL query override; this independent guard concern remains outside this validation.

This report does not mark the v4 gate accepted: the jobs package failed, and the independent runtime PostgreSQL configuration audit is incomplete.