# Frozen A1 Docker wire-v2 Linux validation

- Run date: 2026-11-03 (Asia/Shanghai).
- Workspace checked: `E:\ResDomain`; it is not a Git worktree (`git status` / `git rev-parse` report not a repository). Tested state is the supplied immutable archive, not an inferred repository revision.
- Exact input: `D:\BioAgent-docker-wire-gate-v2-20261103\evidence\wire-gate-v2.zip`, SHA256 `adc9b937f0b8097a3af55243244d214080dd72806f7e8094314042cc2ea54e41`.
- Package version: wire-v2. Manifest SHA256 `5724c030b612fc2786d5692ab9aa5c1d0ea02140c5a45b816d46dae3d921923e`; all 145 listed files matched their SHA256 with no missing, extra source, or mismatched files. Archive metadata also contains unlisted `local-tests-v2.log`, which is excluded from the source inventory.
- v1 comparison: `tests/test_a1_docker_wire_linux.py` is byte-identical between v1 and v2, SHA256 `38782471016638e805f586c95a7ef15311a93cd3d3e5cf3363e12351c38cde4f`; six test methods.
- Submit command: `ssh tianhe 'cd "$HOME/a1-docker-wire-linux-v2-20261103" && sbatch job.sh'`.
- Slurm job `7283206`, account `trial`, partition `ft_test`, QOS `normal`, node `cn6153`, UID `2046` (nonroot), 1 task/CPU, 4G, 15-minute limit; COMPLETED, exit `0:0`, elapsed 8 seconds.
- Test command: `python3 -m unittest discover -s tests -p test_a1_docker_wire_linux.py -v`; ran from node-local `/tmp/a1-docker-wire-linux-v2-7283206/source` using existing account Python 3.11.18 at `$HOME/a1-venv/bin/python3.11`. Stdlib preflight passed; isolated node-local HOME/TMPDIR were used, credentials were not inherited, and no dependencies were installed.
- Test result: **6 passed, 0 failures, 0 errors, 0 skipped** (`Ran 6 tests in 5.336s`, `OK`).
- Remote archive hash matched before execution. Remote and node-local source manifest checks passed before and after tests (145/145, zero mismatches). Node-local run directory was removed by its cleanup trap. Full logs and scheduler records are copied here.
- No source/test/package files were edited. No Docker daemon or production service was used; the fake daemon wire tests do not establish production Docker permissions.