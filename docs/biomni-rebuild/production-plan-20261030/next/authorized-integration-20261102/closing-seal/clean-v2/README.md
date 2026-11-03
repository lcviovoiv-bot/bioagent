# Closing seal v2 validation

Tested worktree: `D:\BioAgent-closing-seal-clean-v2-20261102`.

The snapshot was pinned to base commit `c82eb8b21a94e99a0ca41bbb50808192d89e7caf` (tree `51307bf5f4e442c79cf084815328ff096891834b`), with all 1,509 base tracked blobs and 29 authorized overlay files hash-verified. The workflow hash matched `b99c67e7fcf064f59850640d9714aff8f9e6bc9dd41d771b78c669b0b366fc70`.

## Results

- `node node_modules/typescript/bin/tsc --noEmit`: exit 0 (pass; `tsc.log`).
- Focused grant/runtime suite, 15 test files, serial: exit 0; 145 passed, 0 failed, 0 skipped (`grant-tests-resume.log`).
- `python tests/check-approved-content-vector.py`: exit 0; Python and TypeScript encoding hashes matched (`approved-content-vector-resume.log`).
- Post-test integrity: 1,515 base and authorized hash entries verified; no missing or extra files, no hash errors, no WIP test, and no `.git` directory (`posttest-clean-snapshot-integrity.json`).

The previous grant log was retained. On resumption, no matching validation process was running and that log had no TAP terminal summary, so its completion was unproven. Its root cause was not established; the focused suite was rerun to completion into a separate log.

Tests used an allowlisted environment, a local SQLite URL, and the pre-existing `node_modules/@prisma/client`; Prisma generation was not run. The shared `node_modules` junction still targets `D:\WorkBuddyCI\workbench-evidence-20261030\node_modules`.

See `final-validation-summary.json` for machine-readable commands and results.
