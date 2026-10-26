# Local Node CI evidence

Run date: 2026-10-26 (Asia/Shanghai).

## Tested source snapshot

- Git HEAD: `7cfbf3e3843d133984c0527724b21e5f1551304b`
- Tracked diff hash (`git diff --binary HEAD`, SHA-1): `80cf204da2fbf01e4986ec150dd590eba16a8815`
- Existing untracked-file content manifest hash (SHA-256, paths plus file bytes): `e06be6502cb7e9f71c13fa3d9525c8c95e0fc57dcf0580170b346a8223555d1f`
- `git status --short` entries at test completion: 28. The evidence directory in this report was created after that snapshot.

## Runtime and command

- Node: `v22.22.2` at `C:\Users\LC\.workbuddy\binaries\node\versions\22.22.2-6\node.exe`
- Python: `Python 3.12.10` at `E:\workbuddy\biogenius\_runner-work\_tool\Python\3.12.10\x64\python.exe`
- Test Bash: `GNU bash, version 5.3.15(2)-release (x86_64-pc-cygwin)` from the SHA-verified PortableGit 2.56.0.4 extraction at `E:\ResDomain\outputs\biomni-local-ci-20261026\tools\portable-git-2.56.0.4\bin\bash.exe`
- Prisma: `5.22.0`; tsx: `4.23.13`. Prisma engine overrides pointed to this workspace's `node_modules/@prisma/engines` binaries.
- Scope: 87 unique Node test files from `.github/workflows/agent-guards.yml`, `ci.yml`, and `biomni-integration.yml`; no files excluded and no `--test-skip-pattern` used.
- Each file ran in its own process with `--import ./scripts/test-env.ts --test --test-concurrency=1 --test-timeout=180000`; outer process timeout was 240 seconds per file.

## Results

- Files: 87 total; 87 passed, 0 failed.
- Tests: 1021 total; 1019 passed, 0 failed, 2 skipped.
- Per-file process timeouts: 0.
- Skip reasons: `tests/airway-freeze.test.ts` skips one symlink case because symlinks are unsupported for this platform/account; `tests/tianhe-yh-smoke.test.ts` skips one symlink case because this Windows runner cannot create a local symlink.
- Per-file commands, counts, elapsed time and logs are in `per-file.csv`; selected paths are in `selected-files.txt`; all 87 test logs are under `logs/`.
