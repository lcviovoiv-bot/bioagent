# Biomni launch integration — 2026-10-26 (Asia/Shanghai)

This integration starts at main `a719ad2e45be99dd2cd0945a20fbcae5e8eb24cd`.
It includes PR #287 through PR #289, first at `a49bd18f`, then updated to
`00d84aa0766e32fe79d4278a0cb9b9ce7bdc2593`. Existing dirty worktrees and
production settings were not modified. PR #286's alternate source-lock changes
were compared but not imported: this branch preserves the pinned upstream source.

## Integration corrections

- Keep the legacy credential-bearing A1 executor disabled. Execution-block
  counts do not prove exact tool-call counts inside arbitrary generated code.
  PID namespace lifetime tests alone do not establish complete isolation.
- Use `preflight_tool_call_budget_invalid` only for request validation. Historical
  `tool_call_budget_exceeded` remains ambiguous/post-dispatch and cannot release
  a reservation as proof that execution never started.
- Interrupted HTTP response bodies retain `execution_unknown` and frozen funds.
  A database-backed regression covers both a cancellation race during a runtime
  budget failure and an ordinary running request with a reset response body.
- Add a separate hosted Linux/Node integration workflow so these checks do not
  depend on the offline Windows runner. Existing workflows remain required;
  adding this workflow does not claim the whole repository CI is green.
- Require exact significant-gene set equality in live scientific acceptance;
  header-only or truncated significant tables must fail. Six focused regressions
  cover completeness, extra rows, missing values, thresholds and duplicates.

## Evidence interpretation

The imported V49 original live harness receipt is failed (`ERR_ASSERTION`), with
an empty top-level artifact list. Its nested runtime record is completed and
settled. The failure was a number/bigint size assertion. Separate authenticated
recovery and posthoc records report four artifacts verified and one settlement,
with no additional provider calls. Preserve both records; do not rewrite the
original harness as having passed.

The independent x86 baseline comparison records identical full-table hashes for
63,677 genes and 790 significant genes. The ARM-to-x86 comparison retains its
original failed tolerances (5 log-fold-change violations and 13,679 adjusted-p
violations). These are distinct comparisons. Full numeric tables were not
independently recomputed in this integration run.

## Validation scope

Local validation uses isolated temporary databases and synthetic providers.
The latest focused Node run passed 72 tests with one Windows symlink skip;
18 additional runtime/billing/lease/source-reuse tests passed. TypeScript passed.
The production build also passed with test-mode external-service suppression.
The six new significant-set regressions passed without running paid inference.
Earlier Python validation on Windows exposed seven directory-fd errors in the
POSIX input-vault tests; those require Linux rather than weakened file checks.

The dedicated Tianhe archive is bound to code commit
`70b687ed5e42825b7bbd104089d2454bbd6d6932`, SHA256
`b9dda203102afac3634f08f24d7314f1062202513bb95c3e68ab61b24819023d`.
The remote directory is separate from all existing environments. Test evidence
must identify the actual job, host, source digest, skips and failures. Passing
unit/contract suites does not certify cgroup delegation on that host.

Tianhe Slurm job **6450895** completed on **cn6157**, Python 3.11.16, in 28s:
**265 tests, 261 passed, 4 skipped, zero failures/errors**. Three skips require
sealed memfd capability and one is a Windows-specific assertion. Read-only
environment checks found no writable delegated cgroup root or
`cgroup.subtree_control`; sandbox deployment acceptance remains blocked there.
The source archive hash was verified before extraction. Receipts and suite logs
are preserved under `evidence/launch-integration-20261026/`.

## Remaining release gates

- GitHub run `40296764698` did not start either hosted job. Check annotations
  explicitly report failed recent account payments or a spending limit that
  needs increasing. The existing `biogenius-win-runner` is offline and the
  original workflows remain queued. This is an infrastructure/account block,
  not an executed test failure. The user subsequently selected local and Tianhe
  validation instead of account remediation. Report those executions with their
  actual versions and coverage; do not present them as green hosted Actions.
- Generic production model capabilities, immutable rates, actual usage, durable
  reservation/reconciliation and unknown-cost handling must be wired end to end.
- The final deployed SHA needs real cgroup, filesystem/network, cancellation and
  cleanup acceptance on its selected execution host. Tianhe namespace support
  must not be promoted into proof of delegated cgroup availability.
- Select and pin the supported scientific runtime. Do not relax cross-architecture
  tolerances just to turn the comparison green.
- Complete final CI, backup/restore, same-SHA release-artifact checks and a bounded
  rollout/rollback rehearsal before enabling multi-user production.

No production flags, paid inference or live billing operations were enabled by
this integration work.

## Tencent target and local CI follow-up

The confirmed deployment target in `deploy/tencent-cloud/README.md` is
`1.117.65.211`, domain `bioagent.cloud`, application directory
`/opt/biogenius/app`. The local `biogenius` SSH alias names that same address;
current DNS A lookup also returns it. Public HTTPS probes returned 200 for `/`
and `/login`, and 401 for unauthenticated `/api/wallet`. These probes used the
local HTTP proxy; they do not establish the deployed commit, gateway health,
authenticated workflow, or acceptance of this candidate. SSH authentication
remains unavailable, but the subsequently supplied local Tencent API credential
enabled read-only inspection through the already-online TAT agent. No credential
contents, new SSH key or permission changes were needed.

API inventory matched exactly one existing instance to that public address:
Shanghai (`ap-shanghai`), Lighthouse `lhins-qjfyga9u` (`BioGenius`), Ubuntu 24.04,
2 CPUs and 2 GiB RAM, running. TAT invocation `inv-1ad3q806i4`, executed as
`biogenius` at 2026-10-26 09:34 UTC, reported host `VM-0-16-ubuntu`, x86_64,
checkout `12c8a97ce86301ca165bd595ad12111bfcb3ea3a`, and build ID
`Msqnju_LRI03hGeMsapzx`. The checkout is an ancestor of this candidate, with no
unstaged tracked changes. This does not independently bind the running build
to that checkout. Next and gateway were active; internal `/login` and gateway
`/health` both returned 200. No authenticated scientific workflow was run.

Follow-up TAT invocation `inv-1ad3rj02a7` found no installed Biomni worker or
former acceptance service. The host has cgroup2, but no worker delegation has
been established. Production A1 enablement flags are unset. The prior scientific
runtime files still exist, but this is not a current isolated execution proof.
At inspection, memory available was 1324 MiB and disk free was 5.8 GiB. Prior
x86 baseline evidence reports approximately 1.0 GiB memory peak, so host
headroom must be measured before colocating scientific execution. No deployment
or production configuration was changed.

Production services belong on Tencent Cloud. Tianhe is preferred for safe
builds, tests, validation and trusted computation; its missing cgroup delegation
does not justify running arbitrary generated A1 code with weaker isolation.
No new paid resource, credential privilege or security configuration is part
of the current changes. Any required host security change needs a concrete
approval before execution.

Local CI exposed an AST fingerprint representation difference between Python
versions. The projection now labels canonical AST JSON explicitly and retains
the original source byte locks, protocol literals and tool descriptors. Tests
cover absent/empty type parameters, nonempty parameters and a changed function
body. This is a provenance-format correction, not a scientific rebaseline.
The live artifact-size assertion now compares bigint values directly.

The strict ARM-to-x86 result remains failed at the frozen tolerances. Identical
significant gene sets and the passing x86-to-x86 comparison cannot replace that
check. The next scientific comparison must identify the actual intended
production runtime and preserve all input, script and output hashes.

Model-cost tracing confirms that the loopback HTTP broker currently calls
`ModelBroker.complete` directly. `LedgeredModelBroker` and `ModelLedger` have
tests but no production registration/HTTP/reconciliation connection. User
credit settlement is distinct from provider spend; successful TaskBill
settlement must not be presented as actual model-cost reconciliation.

## Second Tianhe Linux round

Job **6451726** completed on `cn6157` / `ft_test` in 26 seconds, Python 3.11.16
on aarch64: **322 test outcomes, 318 passed, 4 skipped, zero failures/errors**,
28 executed suites. Three skips require sealed memfd capability and one is a
Windows-only assertion. `check-admin-console-isolation.py` was not run there
because Node dependencies were unavailable; its local execution passed.

The exact working-tree archive SHA-256 is
`61c18b4eb64f276f55aeaa222caa9100c0a03ea12221648ea7345f4f54c30781`.
It includes uncommitted changes based on `7cfbf3e3`, not just a clean HEAD.
The per-file manifest SHA-256 is
`9a9cccc2502bb1106ca9a519218e937618d7524554ae6745d39b7f14c3dd0779`.
The source archive and full manifest remain in the local output directory;
compact receipts and suite logs are committed under `local-tianhe-ci/`.

The first attempt, job 6451638, failed before executing any test because its
runner rejected Slurm-created log files. That receipt remains intact. Attempt 2
used the same source archive and a corrected runner, SHA-256
`dceda3086c2b697eb6d745fcf5bab593791089068ce73a61a382a02fbd9c5d1f`.
Requested bounds were one task, one CPU per task, 4 GiB and 15 minutes; the site
scheduler reported a 64-CPU whole-node allocation. No packages were installed,
no paid model calls were made, and no production settings changed.

Post-run comparison identifies seven later changes (workflow, documentation,
TypeScript worker error handling and four Node fixtures). All executed Python
test files and worker Python/source-lock files remain byte-identical to the
snapshot. The later TypeScript change is validated locally, not attributed to
this Linux run. The cgroup inspection is still blocked; this does not certify
arbitrary A1 sandbox execution. Available Tianhe partitions report ARM nodes;
no usable x86 node or preinstalled x86 QEMU was found in the inspected paths.

## Final local validation

Node 22.22.2 executed all 87 unique test files referenced by the three relevant
workflows: **1,021 total, 1,019 passed, 2 platform symlink skips, zero failures**.
Each file ran in a separate bounded process; no file timed out and no test-name
exclusion was used. Logs and the tested working-tree fingerprints are under
`local-node-ci/`. The previous 1,019-test run with ten failures is retained as
an earlier failed run, rather than replaced with a success claim.

Fixes include owned temporary databases with complete connection cleanup;
canonical notification fixture DDL without relaxing production CHECK/audit
constraints; current catalog-to-A1 approval tests that retain the refusal of
demo overrides; and a stable `StagedInputError.code` in worker failures.
Verified-execution tests invoke the real fixed upstream Python function over
authenticated loopback HTTP but explicitly simulate the OS isolation boundary.
They are not evidence of production sandbox deployment.

HPC claims no longer select an agent-local executable. The trusted local map
remains authoritative, invalid resource values fail before submission, and the
agent requests explicit scheduler wallclock/memory limits. These requests do
not establish aggregate-memory enforcement on Tianhe. No agent was deployed.

The full local suite uses an isolated PortableGit Bash distribution verified
against SHA-256
`b1f3e52216e2ed6882d1bebfd4d3fdf319bec40d2edbbf9fd26ec4fd3fce7ed1`;
no system Git installation or persistent PATH change was made. Local owned
PostgreSQL tests passed in all four Go packages, using Go 1.27.3 and PostgreSQL
17.11; this differs from the workflow's Go 1.24.4 pin and is reported explicitly.
TypeScript, reviewed-test coverage structure, public-brand, SKU/catalog and
plan-consistency checks passed. The final Node 22 production build also passed,
with test-mode external-service suppression; its local output is not a deployed
Linux release artifact. None of these checks completes the open
production isolation, actual model-cost or strict cross-architecture gates.
