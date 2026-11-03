# PR439 Node CI log comparison

Read-only log audit for PR 439 at head `c82eb8b21a94e99a0ca41bbb50808192d89e7caf`.

## Run and jobs

- GitHub Actions run `41449479000`, completed with conclusion `failure`.
- Node job `125290819662`, `node-integration`: `failure`.
- `linux-contracts` job `125290820040`: `success`.
- PR head and run head both matched `c82eb8b21a94e99a0ca41bbb50808192d89e7caf`.

## Group results

- `npx tsc --noEmit`: success.
- Execution grant persistence and approved content binding: 134/134 passed, 0 failed, 0 skipped.
- Runtime watchdog preserves unsettled execution funds: 23/23 passed, 0 failed, 0 skipped.
- Approval, execution outcomes and artifact custody: 297 tests, 284 passed, 13 failed, 0 skipped.
- The Node job and overall run remain failed.

## Failure comparison with cd9327

The baseline is run `41444453077`, head `cd9327cfc0a37292b11d505544c88b2dadcea647`, node job `125273985694`. Baseline log SHA-256 is `2224c5e204aae2e2d0d57f6885c4a4abd426ce97acb032a2a557f868eeba6b00` (249,422 bytes). Current log SHA-256 is `02c021284bcd052c4fb81785cb02a018ff73df1a25ea845667584a2115f5a16c` (248,548 bytes).

Leaf failures decreased from 14 to 13. The tombstone case `reads a settled cancellation tombstone that retired past its retention window` disappeared. No new failure name appeared. Twelve other failures retain identical raw diagnostics. One failure's raw diagnostic moved source location/offset; normalized comparison shows no semantic diagnostic changes. In that case, `settles a claim-time storage fault as a proven pre-execution failure`, the assertion still expects `execution_storage_unavailable` but receives `dispatch_authority_required`; the mismatch remains.

`failure-comparison.json` preserves the exact raw leaf comparison, including full failure blocks. `failure-comparison-normalized.json` records the source-location-normalized comparison. `group-summary.json` records each test group count. Complete current and baseline logs are retained under `results/`.

## Commands

```powershell
py E:\ResDomain\outputs\pr439-c82eb8-node-log-audit-20261102\fetch_compare_readonly.py
py E:\ResDomain\outputs\pr439-c82eb8-node-log-audit-20261102\results\fetch_job_groups.py
py E:\ResDomain\outputs\pr439-c82eb8-node-log-audit-20261102\results\fetch_steps.py
py E:\ResDomain\outputs\pr439-c82eb8-node-log-audit-20261102\results\compare_normalized.py
```

The helper makes the scoped read-only GitHub API calls and downloads the exact job log. The comparison scripts only parse the retained baseline and new log. Hashes for both complete logs and comparison artifacts are in `results/artifact-sha256.txt`.

## Retrieval and safety

Used the existing GitHub API helper at `D:\BioAgent-coordination-20261102\github-curl-api.py` with its configured GitHub CLI path, then the existing GitHub Actions job-log redirect flow. The API redirect host was validated as `*.blob.core.windows.net`; the signed redirect was held only in memory and was not written or printed. The downloaded log was fetched without GitHub credentials. No runner was started, no repository/source was edited, and no production operation occurred.

