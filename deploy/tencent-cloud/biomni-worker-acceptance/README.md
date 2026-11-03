 Biomni-worker acceptance (A1 default off)

This directory documents **read-only / dry-run** acceptance for the isolated
Biomni A1 RPC worker. A1 remains disabled. Nothing here provisions production,
flips feature flags, writes secrets, or changes DNS/ICP.

## Immutable runtime and storage prerequisites

This is a proposal and a read-only prerequisite check. A1 remains disabled.
Nothing here provisions or authorizes a host, a production service, or an
execution. `immutable_runtime.py` is not wired into the worker backend.

An operator must provision a separately reviewed source tree and runtime tree,
and a root-owned immutable manifest with this structure:

```json
{"version":1,"trees":{"source":{"root":"/absolute/source","files":{"code.py":"<lowercase sha256>"}},"runtime":{"root":"/absolute/runtime","files":{"bin/python":"<lowercase sha256>"}}}}
```

The snapshot and storage checks require Linux; other platforms are rejected.
The manifest must enumerate every regular file in each tree and be generated
from the independently reviewed build, never from the live worker checkout at
startup. The checker requires root ownership, no writable bits on tree objects
or manifest, no group/world writable ancestors, no symlinks, special files or
hard-linked regular files, non-overlapping trees, exact inventory and hashes.
It trusts root and assumes no privileged concurrent mutation. Python runtimes
using symlinks or hard links require a separately prepared compatible image.

`verify_bounded_storage(path, max_bytes=..., max_inodes=...)` checks the actual
mount table for an exact writable tmpfs filesystem-root mount and checks its
reported total byte and inode capacities against positive limits. It rejects
unbounded, missing, mismatched, or oversized storage and never falls back to
persistent storage. The mount must already exist; this function does not create
it. These limits are ceilings on the whole filesystem, not evidence of a
dedicated per-run mount. The operator must independently ensure a fixed,
dedicated mount per run and prevent mount substitution throughout execution.

Acceptance additionally requires independent real-host verification of the
namespace and cgroup boundary, resource limits, storage exhaustion behavior,
cancellation and complete cleanup. Static checks and mocked unit tests cannot
establish those properties. Do not enable A1 on the strength of this proposal.

## Remote HTTPS reverse-proxy (RPC stays on loopback)

Keep `rpc_server.py` bound to **127.0.0.1** (see `BIOMNI_RPC_HOST`). Do not
expose the raw RPC port on a public interface. For a remote Node adapter, put
TLS termination in front (nginx or equivalent) and proxy to loopback only.

Example unit: `nginx-biomni-rpc-tls.example.conf` in this directory (self-signed
or operator-managed cert; listen example `:8443` → `http://127.0.0.1:8765`).

Hard rules:

- RPC process: `BIOMNI_RPC_HOST=127.0.0.1`, `BIOMNI_RPC_PORT=8765`
- Prefer nginx TLS termination over binding RPC itself to a non-loopback address
- No DNS cutover and no ICP changes from this acceptance path
- Do not open the public firewall until an explicit later gate

Node adapter (`services/biomni-worker/adapter.ts`) requires **https** unless the
worker hostname is `localhost` or `127.0.0.1`. A remote `http://` URL fails with
`a1_adapter_requires_https`.

## Env checklist (names only; no secrets)

| Variable | Role | Default / gate |
|----------|------|----------------|
| `BIOGENIUS_A1_WORKER_URL` | Node → worker base URL | unset; remote must be `https://…`; loopback may use `http://127.0.0.1:8765` |
| `BIOGENIUS_A1_WORKER_TOKEN` | Node bearer | same value as RPC token; deliver via secret store / `EnvironmentFile`, never commit |
| `BIOMNI_RPC_TOKEN` | RPC bearer (`Authorization: Bearer …`) | required to start; same value as Node token |
| `BIOGENIUS_A1_ENABLED` | RPC enable switch (`=="1"` only) | **`0` / unset (default off)** |
| `BIOMNI_RPC_HOST` / `BIOMNI_RPC_PORT` | listen | `127.0.0.1` / `8765` |
| `BIOMNI_RPC_DB` | SQLite path | operator-writable path |
| `BIOMNI_SOURCE_ROOT` / `BIOMNI_DATA_PATH` | locked source + data | per `biomni-worker.service.example` |

Hard gates in code (do **not** flip to `True` in this PR):

- `A1_TOOL_CALL_COUNTER_SUPPORTED`
- `A1_PROCESS_TREE_EXIT_PROVEN`

Also leave `BIOGENIUS_A1_DATA_ENABLED`, `BIOGENIUS_A1_BROKER_ENABLED`, and related
data/broker switches off unless a separate reviewed gate says otherwise.

## Dry-run acceptance (ENABLED=0)

Script: `./dry-run-acceptance.sh` (Linux; needs `python3`, `curl`).

It starts `rpc_server.py` on loopback with `BIOGENIUS_A1_ENABLED=0`, a disposable
local token, and a temp SQLite DB, then checks:

| Step | Request | Expected |
|------|---------|----------|
| healthz | `GET /healthz` | **200** `{"status":"ok"}` |
| no auth | `POST /v1/approved-runs/execute` without `Authorization` | **401** `{"error":"unauthorized"}` |
| bad token | `POST …` with wrong Bearer | **401** `{"error":"unauthorized"}` |
| good token | `POST …` with matching Bearer | **503** `{"error":"a1_adapter_disabled"}` |

This does **not** enable A1 execution. A 503 with `a1_adapter_disabled` is the
fail-closed proof that the adapter stays off under the default flag.
On current `main` tip, `RpcApplication.execute` may call `_require_online_a1_grant`
before the adapter-disabled preflight. With an empty sandbox policy that surfaces
`503 a1_online_grant_unavailable` first. That is still fail-closed with A1 off.
Preprod `biomni-a1` (2026-11-03) observed `a1_adapter_disabled`; the dry-run
script accepts either code for the good-token case and prints which one appeared.

### Preprod evidence (already verified 2026-11-03 Asia/Shanghai on `biomni-a1`)

- `biomni-rpc.service` loopback `127.0.0.1:8765`, `BIOGENIUS_A1_ENABLED=0`
- `GET /healthz` → 200
- execute with correct token → 503 `a1_adapter_disabled`
- nginx `:8443` self-signed → same codes on `https://127.0.0.1:8443`
