# Linux A1 dependency environment and import: PASS

Slurm job **7283261**, `trial/ft_test/normal`, node `cn6167`, completed `0:0` in **00:01:42**. The private environment installed **51 Linux-resolved, SHA256-locked wheel dependencies**; `pip check` returned `No broken requirements found.` The real `biomni.agent.a1.A1` import passed. A1 was not constructed and no provider was called.

## Exact environment and source

- Private venv: `/vol8/home/hnyy_lc/a1-controller-import-linux-20261103/v3-run-7283261.4ACllg5o/venv`.
- Base interpreter: `/vol8/home/hnyy_lc/.local/share/uv/python/cpython-3.11.18-linux-aarch64-gnu/bin/python3.11`; CPython 3.11.18, Linux aarch64, glibc 2.31. Bootstrap pip 26.2.2 / setuptools 79.0.1 were installed only in the new venv. The shared `~/a1-venv` was not changed.
- Actual source verified before and after import: `/vol8/home/hnyy_lc/biomni/upstream/biomni`.
- Imported source: the fresh, bytecode-free `v3-run-7283261.4ACllg5o/freeze/source` snapshot. Both trees passed the same strict 194-file source lock. This avoids reading pre-existing shared-tree `.pyc` files.
- Source tree SHA256: `7cddddea7dda7f7284dfdcfd58e8592bedaeb4fc9f2809c0589b6459ea7d9f7d`.
- Source lock SHA256: `7b35b95b982f8879104d016284c1aedcaa73fdfe9ef00ce0437a9066ba633531`.
- Installed key versions: pandas 3.1.0; langchain 0.3.30; langgraph 0.3.18; langchain-core 0.3.86; langchain-openai 0.3.35; pydantic 2.14.2. Complete versions: `v3-evidence/installed.txt`.

## Resolution and reproducibility

Tianhe compute and login nodes could not resolve `pypi.org`. Job **7283254** therefore failed during online resolution, after private venv creation succeeded; no application dependencies were installed. Its full logs/accounting remain in `v2-evidence/`, and the original three failure records remain untouched.

`download-linux-wheels-v3.ps1` used the authorized Windows Python/pip to download binary candidate wheels for CPython 3.11 / cp311 / aarch64, specifying manylinux2014 and manylinux_2_17 through manylinux_2_31. The 52 candidate wheels totaled 50,842,132 bytes. This was not a reuse of the Windows dependency lock. The actual Linux Slurm resolver ran `--no-index --find-links` against those wheels and selected 51 packages, thereby evaluating dependency markers on Linux. Its report was converted into the final hash lock, checking every selected wheel's local path and SHA256. Installation then used `--no-index --only-binary=:all: --require-hashes`.

- Authoritative Linux lock: `v3-evidence/linux-requirements.lock`, SHA256 `e4a1825382ea561134891331f7a91b328aa1223faafaef9b967ebf5bae3f6f79`.
- Input manifest: `inputs-v3.sha256`, SHA256 `6428dcd13dd2793363dd20b948586f98ad3cad3cdb488057ba2f221ae2dafec4`; all 59 entries verified before submission and within the job.
- Job script SHA256: `7817e26f55494360b9fc7bad1f849e74ac1a079eeeafe4be7a4f1972b42cc302`.
- Import verifier SHA256: `2bd24e72920c3d4606b36c266c8f52953e2d10bca6cb511294d6be858834f63a`.
- Linux lock converter SHA256: `e34e9c6201ce257b74d816a1332d820387844fc25af233e1fd721719ac994feb`.
- Import result SHA256: `40669a4563ba038cf261acc58f01ff8fd0a6276ccb838885e810a62096261cca`.

To reproduce on Tianhe using retained immutable inputs, run:

```bash
cd /vol8/home/hnyy_lc/a1-controller-import-linux-20261103/v3-input
sha256sum -c inputs-v3.sha256
sbatch --output=/vol8/home/hnyy_lc/a1-controller-import-linux-20261103/v3-input/slurm-%j.out install-job-v3.sh
```

Every submission creates a unique private venv/run directory. The job uses an empty working directory and isolated process environment. Its unique scratch directory was successfully removed; the venv, frozen source, hashes, lock, report, and logs are intentionally retained for review.

## Evidence and limits

`v3-evidence/` contains `slurm-7283261.out`, `job.log`, `accounting.txt`, `resolver-report.json`, `linux-requirements.lock`, `installed.txt`, `artifact-hashes.txt`, and `import-result.json`.

The import disables dotenv loading and registers Python audit blocks for `socket.connect`, `socket.bind`, `subprocess.Popen`, and `os.system`. These are **not OS-level isolation**. No credentials, global configuration, ACLs, DNS, proxy, or shared environment were changed. Windows wheel download used PyPI/CDN network and local cache/disk; jobs used the existing authorized queue and private disk storage. A nonfatal LangGraph pending-deprecation warning appeared.

This validates the controller dependency environment and real locked-source import only. Scientific tools/data, R, A1 construction, provider calls, full task execution, production integration, and production acceptance remain outside this validation.
