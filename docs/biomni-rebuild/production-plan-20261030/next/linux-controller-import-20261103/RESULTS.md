# A1 controller import Linux validation: preflight and stop point

## Tested state and source identity

- Workspace checked: `E:\ResDomain`; not a Git worktree. No source or shared environment files were edited.
- Local source: `E:\ResDomain\BioGeniusIntegration\upstream\biomni`.
- Verified lock: `D:\BioAgent-authorized-execution-20261102\services\biomni-worker\SOURCE.lock.json`, SHA256 `7b35b95b982f8879104d016284c1aedcaa73fdfe9ef00ce0437a9066ba633531`; normalized source tree SHA256 `7cddddea7dda7f7284dfdcfd58e8592bedaeb4fc9f2809c0589b6459ea7d9f7d`; 194 files.
- Local exact lock verification passed before packaging. Frozen source snapshot `source-freeze.zip` is 826,188 bytes, SHA256 `8ad23e2cd19eadba3841ffd8bb8cc731ecb0b6b5ef234093266bc30049c99a34`; it contains only lock-listed source files plus the lock and verifier. No `.env` path was included.
- The existing Tianhe Python `biomni` spec points to `/vol8/home/hnyy_lc/biomni/upstream/biomni`. Strict `a1_executor.verify_source_lock` passed for this actual tree using the authorized lock copy. Batch job 7283239 also passed both actual-source and frozen-snapshot verification (194/194, same tree hash).

## Existing Tianhe environment (read-only audit)

- Python: 3.11.18 at `$HOME/a1-venv/bin/python3.11`.
- Installed: pandas 3.1.0; langchain 1.4.7; langgraph 1.2.19; langchain-core 1.7.3; langchain-openai 1.7.3; pydantic 2.14.2; python-dotenv 1.2.4; requests 2.34.2; tqdm 4.70.1; PyYAML 6.0.3; numpy 2.4.6; langsmith 0.14.16.
- `langchain-community` is missing. `pip` is also missing from the shared venv (`python -m pip --version` failed with `No module named pip`).
- Windows import evidence had langchain 0.3.30, langgraph 0.3.18, langchain-core 0.3.86 and langchain-openai 0.3.35. The shared Tianhe venv has incompatible 1.x versions. No shared venv changes were made.
- The Linux constraints preserve those exact observed versions, along with `pandas==3.1.0` and `pydantic==2.14.2`; the original candidate requirements retain `langgraph==0.3.18`. No dependency resolution, download, installation, or A1 entrypoint import has completed.

## Resolver job attempts

| Job | State | Exit | Evidence |
|---|---|---:|---|
| 7283233 | FAILED, 0 sec | 1:0 | `slurm-7283233.out`: `SLURM_TMPDIR: unbound variable`; no resolver started. |
| 7283237 | FAILED, 0 sec | 1:0 | Isolated `HOME` caused the helper to address the wrong actual-source path; lock check failed before resolver. |
| 7283239 | FAILED, 1 sec | 1:0 | Actual source and snapshot lock checks passed; then `/vol8/home/hnyy_lc/a1-venv/bin/python3.11: No module named pip`. No packages downloaded or installed. |

The resolver script is frozen for independent review at [resolve-job.sh](E:/ResDomain/outputs/a1-controller-import-linux-20261103/resolve-job.sh); the remote copy is `remote-resolve-job.sh`. The source check helper is [verify_remote_source.py](E:/ResDomain/outputs/a1-controller-import-linux-20261103/verify_remote_source.py). Full Slurm output, accounting, job details, runtime records and source-preflight logs are retained in this directory and `results/`.

## Current scope

No dependency install or actual `biomni.agent.A1` import was reached. No provider/model was called, no agent was constructed, no `.env` was loaded, and network was not used by the A1 import. This is not a scientific tools/data/R runtime or production acceptance result.