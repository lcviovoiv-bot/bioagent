# Python09 Linux Tianhe validation

## Source identity

- Frozen source: `D:\BioAgent-authorized-execution-20261102-evidence\model-prepared-ledger-20261102-09\source` (no `.git`; manifest is the source identity).
- `source-manifest.json` SHA-256: `3036954592b690e044804eff5e04dfe6d50ea5fa957eeee8818bbe415f4b96b6`; 106/106 files matched, exact inventory 106, no extras.
- `owned-manifest.json` SHA-256: `25142bfe967c78fedbf8bdcaa1b97a3c2c1d55c72a1733ce904408842de3bd47`; 8 entries.
- Source hashes were verified locally before upload, remotely before execution, on the node-local source copy before/after tests, remotely after execution, and locally at close. No frozen source files were changed. Windows baseline commands/results are retained in `local-baseline/`.

## Python runtime and environment

- Default Tianhe `/usr/bin/python3` is 3.8.10 and was not used. Existing account-owned `/vol8/home/hnyy_lc/a1-venv/bin/python3.11` is Python 3.11.18. The isolated-environment preflight imported stdlib, `requests`, `pydantic`, and PyYAML successfully.
- No runtime or system package was installed or downloaded.
- Provider-credential-like ambient variable names were recorded with set/empty status only, then unset. The record contains no variable values and reports none present. Each suite was launched with `env -i`, an isolated HOME and node-local TMPDIR, no inherited Python/provider/proxy configuration, `PYTHONNOUSERSITE=1`, and bytecode writing disabled. Loopback HTTP bypass was limited to `127.0.0.1,localhost`; HTTP(S) proxies pointed to `127.0.0.1:9`. Each of the 10 process summaries records no credential-like environment variables.
- The HTTP ledger suites use local loopback servers. Provider URL strings in profile/security tests are validation data; no real provider was contacted. No Docker, production database, or external service was used.

## Tianhe job and commands

- Slurm job `7282932`, account/partition/QOS `trial` / `ft_test` / `normal`; requested 1 node, 1 task, 1 CPU, 4 GiB, 15 minutes. `sacct`: `COMPLETED`, exit `0:0`, elapsed `00:00:11` (Slurm reported 64 CPUs in its allocation field).
- Tests ran from a node-local copy at `/tmp/model09-linux-7282932/source` using the existing account Python, with the 10 direct `python -B tests/<suite>.py -v` commands listed in `commands.txt`. `pytest` was not used; the inherited command record says it was unavailable, so the previously successful direct unittest fallback was repeated.
- AST validation parsed all 105 `.py` files using `ast.parse`; `AST_EXIT=0`, `AST_OK_FILES=105`.

## Results

All **87 tests passed**, with **0 failures, 0 errors, and 0 skips**:

| Suite | Tests | Result |
|---|---:|---|
| test_model_guardian_storage | 16 | PASS |
| test_model_prepared_wire | 9 | PASS |
| test_a1_model_registration_contract | 3 | PASS |
| test_model_ledger | 14 | PASS |
| test_model_ledger_content_digest | 8 | PASS |
| test_model_ledger_ddl_recovery | 3 | PASS |
| test_ledgered_model_broker | 9 | PASS |
| test_model_broker | 12 | PASS |
| test_model_broker_http_ledger | 9 | PASS |
| test_llm_profile | 4 | PASS |

The three tests that skipped on Windows ran and passed on Tianhe POSIX:

- `test_private_config_loads_only_exact_owner_mode_and_shape`
- `test_private_config_rejects_symlink_and_short_tokens_without_echo`
- `test_private_database_requires_owner_only_parent_and_file`

No source-side Docker/provider/production integration was exercised; results cover the specified local suites and AST check only.

## Cleanup and evidence

- The job removed its node-local run directory: `RUN_ROOT_REMOVED=/tmp/model09-linux-7282932`.
- `results/` contains all 10 suite logs and command/exit records, AST log, Python preflight, ambient credential-name summary, per-process environment summaries, manifest pre/postflight checks, Slurm accounting/details, and cleanup evidence.
- Remote scripts: `job.sh`, `python-envgate.sh`, and `hash_snapshot.py`; all runner artifacts were kept outside the frozen source.