# Isolated Biomni A1 RPC worker

`rpc_server.py` implements the exact `/v1/approved-runs/execute` contract used
by `services/biomni-worker/adapter.ts`. It authenticates the bearer token,
binds `runId`, revision, idempotency key, input hash, approved plan and budget,
and persists idempotent outcomes in SQLite. The isolated child entry point uses
the public `biomni.agent.A1.go(prompt)` API from the checked-in, hash-locked
source recorded in `SOURCE.lock.json` and `UPSTREAM.lock.json`; the RPC currently
fails closed before launching it because A1 has no exact tool-call counter. No
Python or shell runs inside Next.js or the Node worker.

The service does not install packages, fetch models, or download the Biomni
data lake. An operator must provision a Python 3.11+ environment and any
licensed dependencies and data separately. The child entry point passes
`expected_data_lake_files=[]`, so missing data cannot trigger an implicit
download if execution is later enabled. The child loads only the locked
`biomni` package by file path after Python startup; the source root is never
passed through `PYTHONPATH` or added as a general import directory.
`BIOGENIUS_A1_ENABLED` defaults off.

## Runtime contract

- Node sends JSON `{runId, inputHash, revision, budget, plan}` and
  `Idempotency-Key: <runId>:<revision>` to `POST /v1/approved-runs/execute`.
- The service requires an exact 64-character SHA-256 input hash, positive
  revision, plan id and pipeline id, and integer CPU, memory and tool-call
  budgets within configured maxima. Reusing an idempotency key with another
  payload returns 409. Replaying a completed request returns the stored result.
- A1 can only be enabled after the service checks every locked source file, an
  explicit sandbox policy, non-root UID, matching configured service UID,
  Linux `NoNewPrivs=1`, zero effective capabilities, and an existing data path.
  The example systemd unit also imposes a dedicated service account, read-only
  source, bounded memory/tasks/CPU, private temp/devices and no privilege gains.
- Configure the same token in the Node worker as `BIOGENIUS_A1_WORKER_TOKEN`
  and the RPC process as `BIOMNI_RPC_TOKEN`, using an external secret manager or
  `/etc/biomni-worker/secrets.env`. The example file contains names only and
  no credential values. Keep the RPC bound to loopback; remote deployments
  require a TLS proxy and the Node adapter's HTTPS URL.
- External LLM/API egress must be constrained by the host firewall or an
  approved allowlist proxy. The service requires the explicit
  `BIOMNI_EGRESS_POLICY=allowlisted-proxy-v1` marker and HTTPS proxy setting.
  The systemd example denies all network destinations except loopback and a
  placeholder proxy IP that must be replaced with the deployed proxy address;
  the proxy itself must enforce destination allowlists. It cannot verify that
  an operator has configured the proxy correctly.

## Deployment boundary

`biomni-worker.service.example` is a reviewed contract, not an installed unit.
The checked-in Python runtime is not production-ready until an operator has
provisioned the pinned A1 dependencies, secret delivery, source/data paths,
TLS proxy if remote, and a host policy satisfying the checks above. This repo
does not build a container, pull an image, install packages, or claim A1
execution was validated. Native TypeScript Biomni tools remain a separate
reviewed path; routed tools require the actual approved pipeline worker.

The pinned A1 implementation executes arbitrary Python blocks in a persistent
REPL and does not expose a reliable per-tool counter. Static parsing cannot
count calls inside loops, aliases, or dynamically constructed code, so the RPC
returns `tool_call_budget_enforcement_unavailable` and does not start A1 until
an exact counter is available. This prevents a positive `maxToolCalls` budget
from being silently treated as enforced.

When execution is enabled after that counter is implemented, stdout and stderr
are drained through bounded pipes with a 1 MiB limit per stream; exceeding a
limit kills the process group and returns `a1_logs_too_large`.
