# Windows 378 offline Docker lifecycle probe

This evidence is for the experimental offline fixture only, not A1 startup or production readiness. Base for this slice: PR #405 `622a119f47d5520b4351e8b20d386f12e364f8fa`. The host is the user-confirmed DESKTOP-PDFF378, Docker Desktop Linux amd64. This execution used an already cached Alpine image pinned by `sha256:28bd5fe8b56d1bd048e5babf5b10710ebe0bae67db86916198a6eec434943f8b`; no image was built or pulled, no model, network, broker, provider key, production service or data was used.

The trusted fixture controller recorded a fresh run and a unique random ownership marker in a new D: SQLite database before Docker create, derived arguments from the policy profile, inspected image and container configuration, started a fixed shell fixture, observed its outcome and removed the exact owned container. The container used non-root UID, `network=none`, read-only root, no host bind, dropped capabilities, no-new-privileges, a 1 MiB tmpfs, 128 MiB memory/swap cap, 0.25 CPU rate and 32 PIDs. The journal is local experimental evidence, not an RPC durable state or model ledger. The random ownership markers and container IDs in the local journal are intentionally not published.

`result.json` reports normal exit, the controller observing its deadline and initiating cleanup, requested cancellation after the journal observed the task running, and a nonzero fixture exit. Docker reported removal of all four exact owned containers. The nonzero exit by itself does **not** prove tmpfs exhaustion. Deadline observation does not prove the payload's exact exit time. The output explicitly preserves `a1_cleanup_proof=unknown`: Docker removal alone is not proof of all A1 process-tree, broker, input/output or ledger cleanup.

To repeat on an isolated trusted Windows host with the exact pre-existing image, use a new private journal path and explicit trusted Docker CLI/config/daemon settings:

```powershell
python -B scripts/a1_docker_offline_smoke.py --docker-executable '<absolute Docker CLI path>' --docker-config '<absolute Docker config directory>' --docker-host '<trusted Docker daemon endpoint>' --journal '<new private SQLite path>'
```

The script refuses an existing journal, uses only hard-coded offline fixture commands, does not pull images, and has no RPC registration. Failed or ambiguous daemon operations remain unknown; a recorded exact name/owner can be conservatively reconciled without automatic redispatch. The current reconcile implementation and journal are not production hardened for restart, access control or concurrent RPC cancellation.

Locally, 17 light Python mock tests passed on 2026-11-02; actual heavy suites remain assigned to Tianhe. The real fixed Alpine fixtures are not the scientific runtime, do not enforce aggregate controller CPU/memory or model quota, do not prove code/credential isolation under adversarial execution, and do not cover model usage, capability revocation, signed approvals, artifacts, full process-tree cleanup or unattended Windows/daemon restart. Do not enable A1 using this evidence.

`recovery.json` reports a separate test that injected an ambiguous cleanup response while leaving only the test-owned container present, then reconciled its exact saved name, owner and container ID. Docker confirmed removal; the execution outcome remained `unknown` and no automatic redispatch occurred. This was fault injection in the controller, not a Docker daemon disconnect or restart. No other container was touched.

`rpc-cancel.json` records an in-process RPC state-machine probe using a real isolated fixture container and a synthetic injected executor/cancellation handler. It explicitly bypassed A1 preflight. After cancellation, Docker confirmed fixture removal, RPC returned cancellation requested, the executing call and persisted status remained `execution_unknown`, and the same request was refused on retry. No A1 cleanup was claimed and no real broker or scientific task ran. This does not establish a deployable Docker executor or full A1 integration.
