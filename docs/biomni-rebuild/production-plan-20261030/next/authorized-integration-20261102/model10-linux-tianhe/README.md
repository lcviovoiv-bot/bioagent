# Model registration client 10 Linux Tianhe validation

## Frozen source identity

- Source snapshot: `D:\BioAgent-authorized-execution-20261102-evidence\model-registration-client-20261102-10\source` (no `.git`; manifest identifies content).
- `source-manifest.json` SHA-256: `0d1a6599d90ce9cd44957d6ff719340e04c70953a30e1b4e0a80969031ffd03f`; all 110 listed files and the exact 110-file inventory matched before and after execution.
- `owned-manifest.json` SHA-256: `75e864fdc5fcc27476550f552312091d8379e2933ce0924fc758f9a7816469bc`; 3 owned entries.
- No source, test, fixture, lockfile, dependency, or repository file was changed. The node-local copy passed manifest/hash verification before and after the suites.

## Windows history retained

`windows-baseline/` preserves the supplied `verification-summary.json`, `commands.txt`, and original test logs. The summary records the initial Windows failure in `test_bootstrap_exact_request_and_immutable_snapshot`: its local HTTP wait exceeded the configured 1 second and failed closed. The unchanged-source retry ran the same suite once, passed all 15 tests, and exited 0. Neither threshold nor source was changed; Tianhe ran the suite once without retry.

## Runtime and isolation

- Existing account-owned `/vol8/home/hnyy_lc/a1-venv/bin/python3.11`, Python 3.11.18; no runtime or system package was installed or downloaded.
- Provider-credential-like ambient variable names were recorded with status only and unset; none were present. Each test process ran under `env -i`, isolated HOME and node-local TMPDIR, `PYTHONNOUSERSITE=1`, and bytecode writing disabled. Process summaries show no credential-like variables. HTTP(S) proxies point to `127.0.0.1:9`; bypass is limited to `127.0.0.1,localhost`.
- Test scope was synthetic authority with local loopback HTTP and temporary SQLite. No actual provider credentials, provider service, Docker, or production database was used.

## Tianhe run

- Slurm job `7282944`, account/partition/QOS `trial` / `ft_test` / `normal`; requested 1 node, 1 task, 1 CPU, 4 GiB, 15 minutes. `sacct` reports `COMPLETED`, exit `0:0`, elapsed `00:00:08` (64 CPUs in Slurm's allocation field).
- Six direct `python -B tests/<suite>.py -v` commands ran sequentially using Python 3.11.18; the exact suite commands and per-suite exit codes are in `results/*.command.txt`.

| Suite | Tests | Result |
|---|---:|---|
| test_a1_model_registration_client | 15 | PASS |
| test_a1_authorized_client_boundary | 8 | PASS |
| test_a1_guardian_exec_client | 5 | PASS |
| test_model_guardian_storage | 16 | PASS |
| test_model_prepared_wire | 9 | PASS |
| test_ledgered_model_broker | 9 | PASS |
| **Total** | **62** | **62 PASS, 0 FAIL, 0 SKIP** |

The initial Linux run of `test_bootstrap_exact_request_and_immutable_snapshot` passed within the existing configured limit; the suite reported `Ran 15 tests in 1.017s` and `OK`. No retry was run.

AST validation passed for all 107 Python files (`AST_OK_FILES=107`).

## Cleanup and artifacts

The node-local run directory was removed: `RUN_ROOT_REMOVED=/tmp/model10-linux-7282944`. The `results/` directory contains all six full suite logs and commands, AST output, Python preflight, credential-name summary, per-process environment summaries, Slurm accounting/details, and source pre/postflight hashes. The original Windows timeout and unchanged-source retry logs are separately preserved under `windows-baseline/`.