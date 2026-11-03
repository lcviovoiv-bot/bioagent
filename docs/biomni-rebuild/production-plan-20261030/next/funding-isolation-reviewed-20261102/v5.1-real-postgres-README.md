# Funding isolation v5.1 Tianhe validation

## Tested source

- Frozen snapshot: `D:\BioAgent-funding-isolation-20261102-v5.1` (no `.git`; manifest defines tested identity).
- Checkpoint SHA-256: `498275f87e19ae02350dd87d5b1ee4fcae5413aaf36f106bd36fc88b597524a0`.
- Baseline `sourceCommit`: `0853f6247ad1c2e16dec6ea2d8e36f2468796ed1`.
- 62/62 manifest file hashes matched before compile, before submit, and after the job. Manifest records only `control/internal/testpgconfig/identity.go` and `config_test.go` as changed from v5.
- No source, tests, snapshots, lockfiles, dependencies, or repository files were changed during validation. Prior v5 failure evidence remains in its separate output directory.

## Compile commands

Toolchain: `E:\ResDomain\_tools\go\bin\go.exe`, Go `1.27.3 windows/amd64`, `GOOS=linux`, `GOARCH=arm64`, `CGO_ENABLED=0`, `GOTOOLCHAIN=local`. Run from `D:\BioAgent-funding-isolation-20261102-v5.1\control`:

```powershell
go test -vet=off -c -o E:\ResDomain\outputs\funding-isolation-postgres-v5.1-tianhe-20261102\funding.test ./internal/funding
go test -vet=off -c -o E:\ResDomain\outputs\funding-isolation-postgres-v5.1-tianhe-20261102\billing.test ./internal/billing
go test -vet=off -c -o E:\ResDomain\outputs\funding-isolation-postgres-v5.1-tianhe-20261102\jobs.test ./internal/jobs
go test -vet=off -c -o E:\ResDomain\outputs\funding-isolation-postgres-v5.1-tianhe-20261102\auth.test ./internal/auth
go test -vet=off -c -o E:\ResDomain\outputs\funding-isolation-postgres-v5.1-tianhe-20261102\testpgconfig.test ./internal/testpgconfig
```

All five compile commands exited 0. Exact commands and executable SHA-256 values are in `compile-*.log`.

## Tianhe job

- Slurm job `7282874`; account/partition/QOS `trial` / `ft_test` / `normal`; requested 1 node, 1 task, 1 CPU, 4 GiB, 30 minutes. `sacct` reports `COMPLETED`, exit `0:0`, elapsed `00:00:35` (64 CPUs in Slurm's allocation report).
- Compute node `cn6167`, aarch64; account-owned PostgreSQL `16.4` from `~/v41-validation/WB4S/pg`.
- Job initialized its own node-local cluster at `/tmp/funding-isolation-v5.1-7282874/data`. `pg_controldata` supplied system identifier `7703536239495062948`; the absolute PGDATA path and ID were exported as `BIOAGENT_TEST_PG_DATA_DIRECTORY` and `BIOAGENT_TEST_PG_SYSTEM_IDENTIFIER`.
- Ambient PG-prefixed names and empty/set state were recorded without values, then unset. `results/pg-ambient-7282874.txt` says `PG_NONEMPTY_AMBIENT=<none>` and `PG_UNSET_CHECK=PASS`. Each of the five executable environment summaries records `PG_NONEMPTY=<none>` and `MATCH` for all six required BIOAGENT/database URL variables.
- All three test URLs were literal loopback IP, exact job-specific port and owned database/user, with only `sslmode=disable`:
  - `BIOAGENT_FUNDING_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:57874/bioagent_funding_test_7282874?sslmode=disable`
  - `BIOGENIUS_GO_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:57874/bioagent_wb4r_7282874?sslmode=disable`
  - `WB4R_TEST_DATABASE_URL=postgres://postgres@127.0.0.1:57874/bioagent_wb4r_7282874?sslmode=disable`
- Before database creation or fixture DDL, the read-only probe used `pg_catalog.host(pg_catalog.inet_server_addr())` and `pg_catalog.host(pg_catalog.inet_client_addr())`. It matched system identifier, absolute data directory, `127.0.0.1` server/client, port `57874`, database `postgres`, and user `postgres`. `results/listener-7282874.txt` contains only `127.0.0.1:57874`; PostgreSQL connection logs show client host summary `127.0.0.1` only.
- Full test binaries ran sequentially using `-test.v -test.timeout=10m`; all tests ran, with 0 skips:

| Package | PASS lines | FAIL lines | SKIP lines | Exit |
|---|---:|---:|---:|---:|
| testpgconfig | 6 | 0 | 0 | 0 |
| funding | 12 | 0 | 0 | 0 |
| billing | 30 | 0 | 0 | 0 |
| jobs | 12 | 0 | 0 | 0 |
| auth | 1 | 0 | 0 | 0 |

`TestInsufficientBalanceNoSubmit` passed in the jobs suite. The known failed-no-bill snapshot P2 remains open; this validation does not establish end-to-end GO.

- Cleanup: `PG_STOP_EXIT=0`, `RUN_ROOT_REMOVED=/tmp/funding-isolation-v5.1-7282874`. No production/shared database was used.

## Artifacts

- `job.sh` SHA-256: `407d7c1297388ea7f0328043e8150001fa691c858e02f4899ef7202c64b78b1d`.
- `envgate.sh` SHA-256: `f2258a26af6adaf91032e68bfc43aa9de10c00cf9fa3e06577f807e67d169235`.
- Remote script and all five binary hashes matched local values before submission; both shell scripts passed `bash -n`.
- Complete test, PostgreSQL, Slurm, process-environment, listener, identity, and cleanup logs are under `results/`.