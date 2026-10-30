# Isolated Biomni A1 RPC worker

The trusted credential broker also checks an explicitly configured shared
`BIOMNI_LLM`/`BIOMNI_LLM_MODEL` profile against its private configured model and
fixed upstream destination. A mismatch fails with `broker_model_profile_mismatch`
before a provider request; this does not widen its provider/model allowlist.
An explicit `BIOMNI_TEMPERATURE` is enforced by the broker on outbound requests.
Keep provider credentials in the existing private broker config, never in the
A1 sandbox/controller. See `docs/biomni-rebuild/unified-dialogue-20261027.md` for
the web dialogue profile and deployment acceptance boundary.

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
- A cancellation that arrives before a claim is stored as a tombstone bound to
  the request digest. It carries `expires_at`; once past its retention window
  it retires to `cancellation_retention_expired`, which still refuses the run.
  Retiring never re-authorises an execution, and no cancel-intent row is ever
  reaped. Only `completed` and `failed` rows older than the terminal retention
  window are deleted, so the ledger stays bounded without losing a veto.
- When storage cannot record a cancellation the request fails closed with
  `cancellation_storage_unavailable`. The run stays blocked in that process
  until the tombstone is durably written, because a cancellation that is not
  stored cannot later stop a claim.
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
at-most-once provider-send primitives. `ledgered_broker_http.py` adds run-scoped
HTTP and authenticated usage receipts. This is not connected application-wallet
reconciliation: trusted approval/capability delivery and controller closure still
need application integration. Missing usage and uncertain calls retain their
reservations. Do not enable multi-user production based on fake-provider evidence.

## Durable run-scoped broker (V50)

The trusted control plane registers `Approval` and `RateCard` with
`ModelLedger.register_approval`; registration is deliberately not a public HTTP
endpoint. The returned capability is issued once and must be delivered privately
to its controller. A restart rehydrates approval data from SQLite, without
registering a fresh approval or resetting any cap. Prices must be an operator
verified immutable snapshot in micro-fen per million tokens; client JSON cannot
select them. See `plan-20261022/75_V50模型账本HTTP与关闭对账门禁.md` for the remaining
application-integration gates.

`issue_control_approval` is an alternative trusted-control-plane-only primitive:
it atomically persists a randomly generated capability alongside the immutable
approval, allowing recovery after a lost response. Its SQLite database, journals
and backups contain bearer secrets and must be handled as credentials, never
included in diagnostic exports or made accessible to generated code. This method
is not an authenticated service interface or application integration; matching
approval fields alone does not authorize retrieval. A recovered capability does
not imply that a closed or blocked run may execute.

Start the separate broker as a non-root account with a private mode-0700 ledger
parent and mode-0600 provider/configuration files:

```sh
python3 ledgered_broker_http.py --provider-config /private/provider.json \
  --ledger /private/ledger.sqlite3 --context-limits /private/context-limits.json
```

`context-limits.json` is a list of exact-shape objects with `model`, `validatorId`
and integer `promptTokens`. Each entry is an operator-verified **entire input
context window**, not a text-length/tokenizer guess. The model and validator ID
must exactly match the stored approval. The approval must cover that full bound;
a smaller approved prompt cap refuses execution instead of shrinking the quote.
No default verified profile or prices ship with this service. The operator must
establish the model limit and rate provenance before enabling it.

OIDC discovery for GCP Workload Identity Federation is default-off on this
same loopback process. With an owner-only P-256 key it serves
`GET /.well-known/openid-configuration` and `GET /.well-known/jwks.json`.
`POST /internal/oidc/token` mints one configured subject only for a direct
loopback client that presents a separate mint-token file. The public nginx
gateway does not proxy that path. See
`docs/biomni-rebuild/next/BROKER_OIDC_ISSUER_20261030.md`.

Endpoints (default loopback port 18791):

- `POST /v1/approved-runs/{run}/revisions/{revision}/chat/completions` uses the
  run's bearer capability plus `X-Biogenius-Request-Id`. Reuse the same ID and exact
  body for transport retries. A conflicting body is refused. Calls with settled
  cached responses never resend, including after restart.
- `GET /v1/approved-runs/{run}/revisions/{revision}/usage` uses the same capability
  and returns input/model/rate bindings, conservative committed/held costs and
  per-call usage/status/hashes. It excludes prompts, cached answers and secrets.
- No public register/close/refund endpoints exist. After proving its controller
  has terminated, the trusted control plane calls `ModelLedger.close_run`.
  Closure rejects active reservations, permanently prohibits new request IDs,
  and still allows settled replays. Unknown calls remain held even after closure.

The usage receipt's `reconciliationReady` is true only for a closed run with all
recorded calls settled, no reserved funds and no blocked state. It is a prerequisite
for business reconciliation, not authorization to debit/refund a user. Costs use
the approved conservative rate and do not claim cache discounts or invoice parity.

The server takes a POSIX exclusive file lease before startup recovery; a second
listener cannot mark the first listener's active requests unknown. Handler threads
drain before releasing the lease. On restart, interrupted reservations become
unknown and block further spend. This service does not silently migrate clients
or reuse a global token as a per-run capability.

## Existing model HTTP listener and controller integration

The existing model HTTP listener now requires a `LedgeredModelBroker` bound
to its exact `ModelBroker`, an already registered immutable approval and a
prompt validator. Without these, startup fails closed; the standalone legacy
`model_broker.py --config …` CLI cannot open an unledgered listener. The operator
must not restore the old bypass to make historical acceptance scripts run.
Each request requires a single Bearer capability, `X-Biogenius-Run-Id`,
`X-Biogenius-Revision` and `Idempotency-Key`. Authentication and scope checks
precede token validation and provider I/O. Duplicate IDs with identical bytes
replay the stored receipt; changed bytes are refused. A process-held ledger
lock prevents a second listener from recovering a live owner's reservations.
Startup recovery quarantines interrupted sends; closing waits for active
handlers before releasing ownership. Missing usage and uncertain calls retain
their reservations.

The A1 controller disables SDK and HTTP transport retries, proxies and redirects.
Its request hook writes and fsyncs a private metadata record before allowing a
send, including the run/revision, unique logical-call ID and body SHA256, never
the prompt or capability. Reusing the same request object preserves that ID;
separate calls with identical prompts have different IDs. These client records
live in the controller's temporary state directory and are removed by runner
cleanup. They do **not** implement recovery across controller reruns. The broker
ledger supplies the durable replay barrier, and uncertain runs must not restart
automatically with fresh call IDs.

This is tested HTTP plumbing, not completed production model billing. Trusted
approval/capability provisioning, validated price snapshots and token ceilings,
run closure/revocation and durable platform-cost attribution remain release gates.
The release policy confirmed on 2026-10-26 keeps existing product charges:
the platform bears model costs, recorded separately, without an additional
wallet or organization debit. Accordingly, business-wallet reconciliation of
provider costs is not required; trusted run/job binding and durable platform
cost accounting remain required. Unknown provider costs must not become zero.
Synthetic providers and rates in tests do not validate real provider charges.
Do not enable multi-user production based on these tests or QC-only evidence.

### Fixed-tool startup verification

`BIOMNI_TOOL_PROC_MODE=private` is the default. Operators may explicitly choose
`empty` only for `bwrap-cgroup-v2-deny-v1`, the two source-locked fixed tools.
That option substitutes `--dir /proc` for `--proc /proc`; it is not a claim
about the child mount table and cannot be selected by a request or used for A1.
There is no fallback from a failed private-proc mount.

Before binding its fixed-tool RPC listener, the service runs the real locked
EcoRI function on `GAATTC` through the existing cgroup/gate/cleanup path. The
probe is limited to 6 CPU seconds, 192 MiB, 16 PIDs and at most 10 wall seconds.
It must return site `[2]` with matching source provenance. Failure, including
uncertain cleanup, prevents listener startup. This verifies this probe only;
it does not certify arbitrary A1 execution, historical cgroup cleanup, AppArmor
confinement, storage quota or host-wide concurrent admission.

`preflight()` remains a static check and explicitly reports
`validationScope=static-configuration` and `executionVerified=false`. Deployment
profiles, services and feature flags are not changed by this implementation.
