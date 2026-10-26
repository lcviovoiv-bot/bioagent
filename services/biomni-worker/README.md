# Isolated Biomni A1 RPC worker

`rpc_server.py` implements the exact `/v1/approved-runs/execute` contract used
by `services/biomni-worker/adapter.ts`. It authenticates the bearer token,
binds `runId`, revision, idempotency key, input hash, approved plan and budget,
and persists idempotent outcomes in SQLite. Authenticated
`GET /v1/approved-runs/<runId>` requires the same `Idempotency-Key` and returns
the stored status, revision and `requestDigest`; only completed runs include a
`response`. This digest is the canonical request digest stored by this RPC, not
the caller's `inputHash`. The isolated child entry point uses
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
passed through `PYTHONPATH` or added as a general import directory. Both the
RPC preflight and child verify the locked file set and hashes. This does not
make a mutable directory race-free: deployment must keep the upstream source
and `SOURCE.lock.json` immutable and read-only for the entire execution.
`BIOGENIUS_A1_ENABLED` defaults off.

The Node worker queries stored status for uncertain executions without
resubmitting them. Recovery requires the exact approved request digest and a
valid persisted remote `endedAt`; billing uses that timestamp rather than the
time recovery happens. Structured errors known to occur before process startup
can release the original freeze. Legacy `cancelled` rows are not proof that a
process tree exited and do not automatically release funds. A control-plane
freeze with no local bill mirror remains isolated; a funded approval that never
entered the execution queue can be refunded on its original ledger authority.

## Runtime contract

- Node sends JSON `{runId, inputHash, revision, budget, plan}` and
  `Idempotency-Key: <runId>:<revision>` to `POST /v1/approved-runs/execute`.
- The service requires an exact 64-character SHA-256 input hash, positive
  revision, plan id and pipeline id, and integer CPU, memory and tool-call
  budgets within configured maxima. Reusing an idempotency key with another
  payload returns 409. Replaying a completed request returns the stored result.
- The authenticated status route is bound to the exact run id and revision
  through its required idempotency key. It returns the stored response only
  for `completed` status.
- `DELETE /v1/approved-runs/<runId>` means cancellation was requested. If the
  final outcome cannot be proven, the run becomes `execution_unknown` rather
  than claiming `cancelled` or another settled result.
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

## Legacy execution deployment boundary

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

If execution is enabled after exact accounting and process-tree termination
proof are implemented, stdout and stderr are drained through bounded pipes
with a 1 MiB limit per stream; exceeding a
limit kills the process group and returns `a1_logs_too_large`. The current
service does not prove that every descendant of an A1 process has exited: a
child can create a new session and leave the worker's process group. Therefore
This legacy A1 path remains disabled until both exact tool-call accounting and a per-run
process-tree termination boundary are implemented. Ambiguous runs stay
`execution_unknown` and cannot be replayed or treated as completed/cancelled.

## Separately reviewed broker and scientific-data path (V46/V48)

The newer `a1-broker-cgroup-v2-v1` policy uses a trusted A1 controller and a
credential-free generated-code session. A delegated cgroup bounds the entire
controller/payload tree; bubblewrap separates filesystem, PID and network
namespaces. Explicit callback interception counts execution blocks. This is
separate from the legacy path described above. See the V46/V48 evidence and
remaining release gates under `docs/biomni-rebuild/plan-20261022`.

Scientific custody additionally requires Node
`BIOGENIUS_A1_DATA_POLICY=sealed-inputs-artifacts-v1` and RPC
`BIOGENIUS_A1_DATA_ENABLED=1`. Both default to disabled. Approval records file
identity inside the approval transaction. Node verifies/stages those exact
bytes and streams them to authenticated `/v1/approved-runs/{run}/inputs/{revision}/{file}`.
The RPC accepts identities and receipts, never caller-supplied host paths.
Inputs enter the session as sealed read-only `/inputs/f_{fileId}` snapshots.
General `referenceMounts` remain refused.

Plans explicitly enumerate `params.outputFiles` (safe CSV/TSV/JSON/TXT/PNG/PDF
basenames). Export allows at most16 files,16MiB each and32MiB total. The trusted
parent checks bytes/hash and proves full cgroup cleanup before publishing
opaque run-bound receipts. Authenticated artifact downloads independently
check the receipt identity and file-content SHA256; those two hashes differ.
Unknown execution or cleanup outcomes remain quarantined.

`model_ledger.py` and `ledgered_model_broker.py` provide durable reservation and
at-most-once provider-send primitives. They are not connected production
billing: an approved immutable rate snapshot, validated prompt-token ceiling,
run-scoped HTTP capability delivery and business reconciliation are still
required. Missing usage and uncertain calls retain their reservations. Do not
enable multi-user production based on fake-provider or QC-only evidence.
