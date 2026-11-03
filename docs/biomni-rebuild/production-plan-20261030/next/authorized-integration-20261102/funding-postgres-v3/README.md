# Tianhe PostgreSQL validation — funding isolation v3

## Tested source identity

- Supplied source directory: `D:\BioAgent-funding-isolation-20261102-v3` (read-only snapshot; no `.git` checkout).
- Checkpoint manifest SHA-256: `5dd013f1785519fcb873a4c7aedec9ff2ba379414441f95bc144faf4ee2c1177`.
- Manifest baseline `sourceCommit`: `0853f6247ad1c2e16dec6ea2d8e36f2468796ed1`.
- All 58 manifest-listed source file hashes matched. The actual PG test source was `control/internal/funding/isolation_postgres_test.go`, SHA-256 `9eca25f2cff3d77ad941d849f7ab7a10fa221084aee49e90c186b8926232fa74`.
- This snapshot has no Git revision or uncommitted diff; the manifest is the exact tested-source identifier.

## Toolchain and isolation

- Tianhe host reached via existing SSH alias `tianhe`; Slurm account `trial`, partition `ft_test`, QOS `normal`.
- Compute node `cn6167`, `aarch64`; PostgreSQL `16.4` from the account-owned toolchain at `~/v41-validation/WB4S/pg`.
- Slurm job `7282836` requested 1 node, 1 CPU, 4 GiB, 15 minutes. Actual elapsed time: 10 seconds; accounting state `FAILED`, exit `1:0`.
- PostgreSQL was initialized under `$SLURM_TMPDIR` (fallback `/tmp`) and listened on loopback only, port `57836`. Fresh databases: `bioagent_funding_test_7282836` and `bioagent_wb4r_7282836`. The job cleanup trap stopped PostgreSQL and removed its job-local directory. No production/shared database was used.
- Remote job script SHA-256: `dbbfe029f69de9d235cee4086d2dbcf689ff4517c477438edc29758af9d77064`.

## Commands

Cross-compiled the test executables from the frozen snapshot using Go `1.27.3 windows/amd64`:

```powershell
$env:GOOS='linux'; $env:GOARCH='arm64'; $env:CGO_ENABLED='0'
go test -vet=off -c -o funding.test ./internal/funding
```

Exit `0`; ELF ARM aarch64, statically linked. Executable SHA-256: `edbc1dfcf4517431fe96ee618cc1f582a9d9780861cfd8b45b40893d1c3b75d5`.

Focused legacy billing executable:

```powershell
go test -vet=off -c -o billing.test ./internal/billing
```

Exit `0`; ELF ARM aarch64, statically linked. Executable SHA-256: `6acbb4aed6cde07852aecda66f0916bb7eec7b3c978c4f02988fe64a8482025f`.

Slurm job command (job script is included as `job.sh`):

```bash
sbatch --parsable --output="$HOME/funding-isolation-v3-5dd013f1785519fcb144faf4ee2c1177/results/slurm-%j.out" --error="$HOME/funding-isolation-v3-5dd013f1785519fcb144faf4ee2c1177/results/slurm-%j.err" job.sh
```

The actual funding test ran from node-local scratch with:

```bash
BIOAGENT_FUNDING_TEST_DATABASE_URL="postgres://postgres@127.0.0.1:57836/bioagent_funding_test_7282836?sslmode=disable" BIOAGENT_ISOLATED_PG_CLUSTER=1 /tmp/funding-isolation-7282836/funding.test -test.run '^TestRealPostgresScopeFenceWritersSnapshotAndRoles$' -test.v -test.timeout=10m
```

Exit `1`. The focused legacy regression used:

```bash
WB4R_TEST_DATABASE_URL="postgres://postgres@127.0.0.1:57836/bioagent_wb4r_7282836?sslmode=disable" /tmp/funding-isolation-7282836/billing.test -test.run '^(TestWB4R.*|TestFreeze.*|TestSettleRacing.*|TestConcurrent.*|TestCrossOwner.*|TestResponseLost.*)$' -test.v -test.timeout=10m
```

Exit `1`.

## Results

- **Funding PostgreSQL suite: FAIL (exit 1).** All nine role/privilege subtests passed: five authority-function owners, three transitive predefined server roles, and implicit `pg_database_owner`. Earlier assertions in the main test also completed, including direct old SQL write denial, fence ordering, snapshot pagination/count, and cross-account read denial. The test then failed at `isolation_postgres_test.go:255` while recording a late result after the fence: `funding_isolation_not_ready`. See `results/funding-test.log`.
- **Focused legacy billing regressions: FAIL (exit 1).** `TestWB4RValidateDatabaseURL` and `TestFreezeRequestNoteBindsAllEstimateFields` passed. Real handler/race cases failed at signup with HTTP 503 `{"error":"funding isolation unavailable"}`. Inspection shows the legacy fixture performs `db.Migrate` but does not install the new funding isolation schema, so it does not currently reach the transaction assertions. `TestFreezeSuccessAndInsufficient` was skipped because this command did not set its separate `BIOGENIUS_GO_TEST_DATABASE_URL` variable. See `results/legacy-test.log`.
- Jobs `7282834` and `7282835` were harness-only failures before test execution (respectively missing executable permissions and a malformed newline in the script). The corrected run is `7282836` above.
- PostgreSQL initialization and startup succeeded. The corrected job stopped the server and removed its node-local cluster. Slurm stdout/stderr and PostgreSQL logs are preserved under `results/`.

No source, tests, snapshots, lockfiles, dependencies, system packages, production services, or external databases were modified.

