#!/usr/bin/env python3
"""Run bounded Tianhe checks sequentially and persist per-suite evidence."""
import hashlib, json, os, pathlib, platform, signal, subprocess, sys, time

root = pathlib.Path(__file__).resolve().parent
source = root / "source"
results = root / "results"
results.mkdir(exist_ok=True)
manifest = json.loads((root / "manifest.json").read_text())
env = os.environ.copy()
env.update(NODE_ENV="test", BIOGENIUS_TEST_MODE="1", BIOGENIUS_CONTROL_PROXY="0",
           BIOGENIUS_CONTROL_SERVICE_TOKEN="", BIOGENIUS_GATEWAY_TEST_MODE="1",
           PYTHONDONTWRITEBYTECODE="1", OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1",
           PRISMA_GENERATE_SKIP_AUTOINSTALL="1", PRISMA_SKIP_POSTINSTALL_GENERATE="1",
           CHECKPOINT_DISABLE="1", NODE_OPTIONS="--max-old-space-size=8192",
           SMS_SANDBOX="1", SMS_PROVIDER="sandbox", SMS_REQUIRED="0")
env["PATH"] = "/vol8/home/hnyy_lc/opt/node/bin:/vol8/home/hnyy_lc/biomni-e1/mamba-root/envs/biomni_e1/bin:" + env.get("PATH", "")
env["PRISMA_QUERY_ENGINE_LIBRARY"] = str(root / "engines/libquery_engine-linux-arm64-openssl-1.1.x.so.node")
env["PRISMA_SCHEMA_ENGINE_BINARY"] = str(root / "engines/schema-engine-linux-arm64-openssl-1.1.x")
env["DATABASE_URL"] = "file:" + str(results / "unused-default.sqlite")
env["NO_PROXY"] = env["no_proxy"] = "127.0.0.1,localhost"
node = "/vol8/home/hnyy_lc/opt/node/bin/node"

# The generator platform override is private to this extracted scratch tree.
original_schema = (source / "prisma/schema.prisma").read_text()
import re
native_schema, substitutions = re.subn(r"binaryTargets\s*=\s*\[[^\]]*\]", 'binaryTargets = ["native"]', original_schema)
assert substitutions == 1, "Expected one Prisma generator binaryTargets setting"
(source / "prisma/schema.hpc.prisma").write_text(native_schema)
prefix = [node, "node_modules/tsx/dist/cli.mjs", "--import", "./scripts/test-env.ts", "--test", "--test-concurrency=1"]
suites = [
    ("npm-offline-install", [node, "/vol8/home/hnyy_lc/opt/node/lib/node_modules/npm/bin/npm-cli.js", "ci", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", "--cache", str(root / "npm-cache")], 240),
    ("prisma-generate", [node, "node_modules/prisma/build/index.js", "generate", "--schema", "prisma/schema.hpc.prisma"], 120),
    ("llm-regression", prefix + ["tests/llm-client.test.ts", "tests/agent-model-http.test.ts", "tests/scientific-dialogue.test.ts", "tests/context-compaction.test.ts", "tests/dialogue-model-snapshot.test.ts"], 300),
    ("chat-memory-db", prefix + ["tests/chat-memory.test.ts"], 240),
    ("account-and-sms", prefix + ["tests/public-account-lifecycle.test.ts", "tests/public-sms-login-security.test.ts", "tests/sms.test.ts"], 360),
    ("file-download-boundary", prefix + ["tests/file-download-boundary.test.ts"], 240),
    ("typescript", [node, "node_modules/typescript/bin/tsc", "--noEmit", "--incremental", "false"], 420),
]

summary = {"candidate_commit": manifest["candidate_commit"], "manifest": manifest,
           "platform": platform.platform(), "machine": platform.machine(), "python": sys.version,
           "job_id": os.getenv("SLURM_JOB_ID"), "package_lock_sha256": manifest["package_lock_sha256"],
           "generation_override": {"only_change": "binaryTargets = [native] in private schema.hpc.prisma",
                                   "original_schema_sha256": hashlib.sha256(original_schema.encode()).hexdigest(),
                                   "generation_schema_sha256": hashlib.sha256(native_schema.encode()).hexdigest()},
           "scope": manifest["scope"], "suites": []}
for name, command, limit in suites:
    started = time.time()
    with (results / (name + ".log")).open("w", encoding="utf-8") as log:
        try:
            proc = subprocess.Popen(command, cwd=source, env=env, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
            code = proc.wait(timeout=limit)
        except subprocess.TimeoutExpired:
            try: os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError: pass
            proc.wait()
            code = 124
        except OSError as exc:
            log.write(str(exc) + "\n")
            code = 127
    item = {"name": name, "command": command, "timeout_seconds": limit, "exit_code": code,
            "duration_seconds": round(time.time() - started, 2),
            "log_sha256": hashlib.sha256((results / (name + ".log")).read_bytes()).hexdigest()}
    summary["suites"].append(item)
    (results / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(name, code, item["duration_seconds"], item["log_sha256"], flush=True)
    if name in {"npm-offline-install", "prisma-generate"} and code:
        break
sys.exit(0 if len(summary["suites"]) == len(suites) and all(x["exit_code"] == 0 for x in summary["suites"]) else 1)
