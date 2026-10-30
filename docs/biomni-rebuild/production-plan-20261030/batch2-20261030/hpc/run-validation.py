#!/usr/bin/env python3
"""Bounded, isolated integration checks. Writes each result before the next suite."""
import hashlib, json, os, pathlib, platform, re, signal, subprocess, sys, time
root = pathlib.Path(__file__).resolve().parent
source = root / "source"
results = root / "results"
results.mkdir(exist_ok=True)
env = os.environ.copy()
env.update(NODE_ENV="test", BIOGENIUS_TEST_MODE="1", BIOGENIUS_CONTROL_PROXY="0",
           BIOGENIUS_CONTROL_SERVICE_TOKEN="", PYTHONDONTWRITEBYTECODE="1",
           OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1",
           PRISMA_GENERATE_SKIP_AUTOINSTALL="1", PRISMA_SKIP_POSTINSTALL_GENERATE="1",
           CHECKPOINT_DISABLE="1", NODE_OPTIONS="--max-old-space-size=8192")
env["PATH"] = "/vol8/home/hnyy_lc/opt/node/bin:/vol8/home/hnyy_lc/biomni-e1/mamba-root/envs/biomni_e1/bin:" + env.get("PATH", "")
env["PRISMA_QUERY_ENGINE_LIBRARY"] = str(root / "engines/libquery_engine-linux-arm64-openssl-1.1.x.so.node")
env["PRISMA_SCHEMA_ENGINE_BINARY"] = str(root / "engines/schema-engine-linux-arm64-openssl-1.1.x")
env["DATABASE_URL"] = "file:" + str(results / "unused-default.sqlite")
env["NO_PROXY"] = env["no_proxy"] = "127.0.0.1,localhost"
node = "/vol8/home/hnyy_lc/opt/node/bin/node"
# Only generation platform differs; preserve every model and migration byte.
original_schema = (source / "prisma/schema.prisma").read_text()
native_schema, substitutions = re.subn(r"binaryTargets\s*=\s*\[[^\]]*\]", 'binaryTargets = ["native"]', original_schema)
assert substitutions == 1, "Expected exactly one generator platform setting"
(source / "prisma/schema.hpc.prisma").write_text(native_schema)
prefix = [node, "node_modules/tsx/dist/cli.mjs", "--import", "./scripts/test-env.ts", "--test", "--test-concurrency=1"]
suites = [
 ("npm-offline-install", [node, "/vol8/home/hnyy_lc/opt/node/lib/node_modules/npm/bin/npm-cli.js", "ci", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", "--cache", str(root / "npm-cache")], 240),
 ("prisma-generate", [node, "node_modules/prisma/build/index.js", "generate", "--schema", "prisma/schema.hpc.prisma"], 120),
 ("a1-receipts", prefix + ["tests/a1-registration-receipt-prisma-races.test.ts", "tests/a1-registration-receipt-store.test.ts"], 300),
 ("nextflow", prefix + ["tests/nextflow-freeze-runtime-integration.test.ts", "tests/nextflow-approval-integration.test.ts", "tests/submit-bundle.test.ts", "tests/submit-gate.test.ts", "tests/nf-core.test.ts", "tests/reference-nextflow.test.ts"], 300),
 ("admin-organization", prefix + ["tests/admin-entry-reality-20261030.test.ts", "tests/organization-rbac-quota-races.test.ts"], 300),
 ("workbench", prefix + ["tests/agent-runtime.test.ts", "tests/agent-events-resume.test.ts", "tests/resource-retriever.test.ts"], 300),
 ("artifacts", prefix + ["tests/agent-artifact-archive.test.ts", "tests/archive-active-disconnect.test.ts"], 300),
 ("typescript", [node, "node_modules/typescript/bin/tsc", "--noEmit", "--incremental", "false"], 300),
 ("model-ledger", ["python", "-B", "-m", "unittest", "discover", "-s", "tests", "-p", "test_model_ledger.py", "-v"], 120),
]
manifest = json.loads((root / "manifest.json").read_text())
summary = {"candidate_commit": manifest["candidate_commit"], "manifest": manifest,
           "platform": platform.platform(), "machine": platform.machine(),
           "python": sys.version, "job_id": os.getenv("SLURM_JOB_ID"),
           "generation_override": {"only_change": "binaryTargets = [native] in private schema.hpc.prisma", "original_schema_sha256": hashlib.sha256(original_schema.encode()).hexdigest(), "generation_schema_sha256": hashlib.sha256(native_schema.encode()).hexdigest()},
           "scope": "isolated synthetic integration; not production, live provider, or Worker isolation acceptance",
           "suites": []}
for name, command, limit in suites:
    start = time.time()
    with (results / (name + ".log")).open("w") as log:
        try:
            proc = subprocess.Popen(command, cwd=source, env=env, stdout=log,
                                    stderr=subprocess.STDOUT, start_new_session=True)
            code = proc.wait(timeout=limit)
        except subprocess.TimeoutExpired:
            # Only the session created for this suite; never unrelated HPC jobs.
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            proc.wait()
            code = 124
        except OSError as exc:
            log.write(str(exc) + "\n")
            code = 127
    summary["suites"].append({"name": name, "command": command, "timeout_seconds": limit,
                              "exit_code": code, "duration_seconds": round(time.time()-start, 2),
                              "log_sha256": hashlib.sha256((results/(name+".log")).read_bytes()).hexdigest()})
    (results / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(name, code, flush=True)
    if name in {"npm-offline-install", "prisma-generate"} and code:
        break
sys.exit(0 if len(summary["suites"]) == len(suites) and all(x["exit_code"] == 0 for x in summary["suites"]) else 1)
