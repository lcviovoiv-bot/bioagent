# Integration correction — 2026-11-03

The historical host observations below are retained as evidence, not acceptance of the proposed global capability flags. Integration rejects both False-to-True changes. The installed counter wraps execution blocks; it cannot bound tool invocations inside a block. The namespace observation covers one host and does not prove the deployed full resource and grant policy. Current main retains both legacy gates as False and uses the separately scoped broker path. No deployment or remote configuration is performed by this merge.

Reproducible counterexample: tests/test_a1_execution_limits.py::ToolCallCountingHookTests::test_one_block_can_exceed_real_tool_budget. One block invokes a tool four times with max_tool_calls=1, yet the hook reports one. The regression also asserts the production legacy capability remains disabled.

---

# A1 hard-gate evidence — biomni-a1 2026-11-03

Host: GCP biomni-a1 `34.80.31.64` (ubuntu, Asia/Shanghai reporting)  
Operator: Grok Bot executor via DESKTOP → SSH  
Repo tip referenced: `ghssh/main` at evidence time; a1 worker tree had matching `SOURCE.lock.json` (194 files).

## 1) sandbox_policy_unverified — cleared by verified policy config (not flag flip)

Root cause: `/etc/biomni-worker/rpc.env` lacked `BIOMNI_SANDBOX_POLICY` (empty → preflight 503 `sandbox_policy_unverified`).

Applied on a1 (rpc.env + systemd drop-in):

| Key | Value |
|-----|-------|
| `BIOMNI_SANDBOX_POLICY` | `systemd-restricted-v1` |
| `BIOMNI_EGRESS_POLICY` | `allowlisted-proxy-v1` |
| `HTTPS_PROXY` / `HTTP_PROXY` | `http://127.0.0.1:3128` |
| `BIOMNI_SERVICE_UID` | `1000` (matches `User=ubuntu`) |
| `BIOMNI_SOURCE_ROOT` | locked tree materialized at `.../upstream/biomni` (194/194 hash match vs `SOURCE.lock.json`) |
| systemd drop-in | `NoNewPrivileges=yes`, `CapabilityBoundingSet=` |

Process after restart: `NoNewPrivs:1`, `CapEff:0`, healthz 200.

Smoke after policy only (valid UUID payload): **503 `tool_call_budget_enforcement_unavailable`** — i.e. left `sandbox_policy_unverified`.

## 2) A1_TOOL_CALL_COUNTER_SUPPORTED — Linux proof then True

Command (biomni_e1 Python 3.11 on a1) against locked source:

- call sites in locked `biomni/agent/a1.py`: `[1492, 1505, 1509, 1517]`
- import line: 41 (`run_with_timeout,`)
- `install_tool_call_counter(..., max_tool_calls=3)` → count 3 then `ToolCallBudgetExceeded(count=4, max=3)`
- Result: **`VERIFIED_TOOL_COUNTER`**

## 3) A1_PROCESS_TREE_EXIT_PROVEN — unshare --kill-child proof then True

Argv mirrors `rpc_server._A1_UNSHARE_ARGV`:  
`unshare --user --map-root-user --pid --mount --fork --mount-proc --kill-child`.

Child script forked + `os.setsid()` + sleep; killing unshare parent reaped the tree; `ps` showed **no leftover `child.py`**. Result: **`PROCESS_TREE_PROOF ok`**.

Honest scope: proves whole-tree termination for the legacy executor isolation argv. Does **not** claim broker/cgroup memory/pids/network isolation (that remains the `a1-broker-cgroup-v2-v1` / `bwrap-cgroup-v2-deny-v1` path).

## 4) Code change

`services/biomni-worker/rpc_server.py`: both capability flags `False` → `True` with the comments above.

## 5) Note on newer main `_require_online_a1_grant`

Tips that include `_require_online_a1_grant` still 503 `a1_online_grant_unavailable` for non-`bwrap-cgroup-v2-deny-v1` policies. That gate is orthogonal to these two capability flags. a1/prod worker at evidence time did **not** include that grant gate.
