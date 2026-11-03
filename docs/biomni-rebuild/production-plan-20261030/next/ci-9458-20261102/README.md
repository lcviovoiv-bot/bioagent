# PR 439 CI log audit at 9458e847

Read-only audit of GitHub Actions run `41462916585` for PR 439 in `lcviovoiv-bot/BioGenius`. API metadata confirmed both the run head and PR head equal `9458e847260d9155d07f934a58ba7cef7a9cf62d`.

## Results

- Overall run: **failure**. `node-integration` job `125336264265`: **failure**. `linux-contracts` job `125336264112`: **success**.
- Node TAP groups: `persistent Agent runtime API and worker` 145/145 passed; watchdog/cancel/ledger group 23/23 passed; final integration group 300 total, 288 passed, 12 failed, 0 skipped. Overall node TAP count: 468 tests, 456 passed, 12 failed, 0 skipped.
- Compared with the retained full node log at `c82eb8b21a94e99a0ca41bbb50808192d89e7caf`, leaf failures fell from 13 to 12. The only removed failure is `settles a claim-time storage fault as a proven pre-execution failure`; there are no newly failing names. All 12 remaining failure diagnostics match after source line/column normalization. Exact current names and diagnostics are in `failure-comparison.json`; the normalized comparison is in `failure-comparison-normalized.json`.
- The node log shows the transport cases `one deadline bounds transports even when they ignore AbortSignal` and `REST transport enforces fixed origins, redirect refusal and streaming cap` passing, along with terminal negative case `does not turn a storage-error status into a recoverable terminal outcome`.
- Six focused Linux Python suites passed, 54/54 tests: `test_a1_model_registration_contract.py` (3), `test_model_guardian_storage.py` (16), `test_model_prepared_wire.py` (9), `test_model_ledger_content_digest.py` (8), `test_model_ledger_ddl_recovery.py` (3), and `test_a1_model_registration_client.py` (15). The full `linux-contracts` job concluded success.

## Evidence files

- `pr439-9458-node-integration.log` and `pr439-9458-linux-contracts.log`: complete job logs as downloaded.
- `run-metadata.json`: run, PR and selected job metadata, with byte lengths and SHA-256 hashes.
- `failure-comparison.json`: exact raw leaf failure comparison against the previous full node log.
- `failure-comparison-normalized.json`: comparison after normalizing test source line/column references.
- `summary.json`: run/job conclusions and authoritative Node TAP group counts.

## Retrieval and local state

The script `fetch_compare_readonly.py` fetched only the specified run, PR and job metadata/logs. It reused the provided `github-curl-api.py` helper with the `D:\BioAgent-coordination-20261102\tools-gh\gh.exe` path substituted in memory. Signed log redirect URLs stayed in memory and were supplied to curl through stdin config; they were not placed in argv, printed, or saved. No credentials or environment dumps are included.

The current shell directory was `E:\ResDomain`; the available `E:\ResDomain\BioGenius` checkout was at `0853f6247ad1c2e16dec6ea2d8e36f2468796ed1`, not the CI head. `git status --short --branch` did not finish within 20 seconds, so its dirty/clean state could not be established. This was a CI-log audit; no source checkout was used to run tests and no CI job was rerun.

## Commands and results

- `py E:\ResDomain\outputs\pr439-9458-node-log-audit-20261102\fetch_compare_readonly.py` — exit 0; fetched/validated metadata and downloaded both logs.
- `py E:\ResDomain\outputs\pr439-9458-node-log-audit-20261102\compare_existing.py` — exit 0; local comparison of retained logs confirmed 12 remaining failures, 1 removed, 0 new, and 12/12 normalized diagnostics unchanged.

The CI run itself failed in the Node job and passed in the Linux job. This audit did not execute the repository test suite locally.
