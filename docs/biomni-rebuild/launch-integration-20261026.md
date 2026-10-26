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
violations). These are distinct comparisons. The later ARM locale-control
post-validation did not recompute the x86 comparison; its metrics below are
reused from the recorded full-table report.

## ARM C.UTF-8 locale control

The bounded ARM rerun used the frozen R script and byte-verified counts and
metadata with `LC_ALL=C.UTF-8` and BLAS/OMP thread caps of one. Its result table
is byte-identical to the earlier ARM/C table (SHA-256
`4a4a3abb98ad227470131a3c627b6d284556cc6671d74fc382d87b1dc1af3b27`). The
strict ARM/C versus ARM/C.UTF-8 comparison passed at the unchanged `1e-6`
log2FC and `1e-12` adjusted-p tolerances: 63,677 genes, 790 significant genes,
zero missing-pattern or numeric violations, and zero maximum delta. Therefore
locale alone does not explain or correct the ARM-to-x86 discrepancy.

The original Slurm job **6455133 remains FAILED (exit `20:0`)** because its
post-run guard contained a mistyped expected counts hash. The R analysis itself
completed, but the Slurm outcome is not recast as success. A separate corrected,
read-only post-validation returned exit 0 and verified the frozen script,
counts, metadata, original ARM result, new ARM result, summary/significant
tables, sessionInfo, locale and thread-cap records. It did not rerun R or alter
the Slurm receipt. The sanitized receipt and log are in
[`locale-cutf8-postvalidation-20261026/`](evidence/locale-cutf8-postvalidation-20261026/);
the machine-readable validation records the executed validator SHA-256.

The strict cross-architecture report still records 5 log2FC violations (maximum
`1.0367308104997086e-5`) and 13,679 adjusted-p violations (maximum
`2.2608009859759193e-6`); these counts and maxima are reused from the original
full-table report, not recomputed here. Keep the frozen `1e-6` log2FC and
`1e-12` adjusted-p thresholds unchanged.

A read-only TAT column diagnostic verified the recorded x86 table identity
(4,940,602 bytes; SHA-256
`cfba29234b0f3b9943b0ce5d6556822e39580bcc3539af331cd50bb52809b82f`) and
compared its compact summary with the local ARM table. Both contain 63,677
unique gene IDs with matching gene-ID and `baseMean` normalized hashes. The
first differing exported field in TSV header order is `log2FoldChange`; hashes
also differ for `lfcSE`, `stat`, `pvalue` and `padj`. NA counts match in every
column. Among the previously reported example genes, x86-minus-ARM log2FC is
`-1.0367308105e-5` for `ENSG00000122545`; the padj delta is
`1.571344215e-6` for `ENSG00000115594`. These selected rows illustrate the
existing failure and are not a new all-row tolerance calculation.

The compact diagnostic does not establish computational cause. If further
localization is needed, retrieve the existing x86 full table by its recorded
hash and compare every gene/column against ARM. Until then, the evidence rules
out locale as the sole cause but does not distinguish architecture-specific
floating-point behavior from compiled runtime/library differences. Script,
ARM/x86 summaries, sanitized TAT receipt and comparison JSON are preserved in
[`column-diagnostic/`](evidence/locale-cutf8-postvalidation-20261026/column-diagnostic/).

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

Model-cost tracing at the preceding integration checkpoint found the loopback HTTP broker called
`ModelBroker.complete` directly. `LedgeredModelBroker` and `ModelLedger` have
tests but then had no production registration/HTTP/reconciliation connection. The later
HTTP change below removes that bypass; production registration and reconciliation
remain open. User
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

## Third Tianhe round: model HTTP ledger and real SDK

Job **6453875** completed on `cn6157` / `ft_test` in 42 seconds. The exact
working-tree archive, including eleven new files, is SHA-256
`a9216894555c53ac4a2b3c4e7a46fbd099ae5b32986fa6b6d5aafbc92ba8d977`;
its parent is `c0465ef975e123a86ba91d752c3b85b80940b5e5`, with uncommitted
changes explicitly included. The per-file manifest hash is
`cca6720d01fde6d99ddffd9fc808e9a0a821bbbe5ae11a6e13c5fc3c06b716d8`.

The Python/SDK run recorded **347 total, 343 passed, 4 skipped, zero failures
or errors**. Three skips require sealed memfd support; one is Windows-only.
The Node-dependent admin-isolation wrapper was not run on Tianhe, where its
dependencies are absent. No dependency installation occurred. The request was
1 CPU/task, 4 GiB and 15 minutes; Slurm allocated 64 CPUs under its whole-node
policy and recorded batch MaxRSS 127284K. Tianhe cgroup preflight remains
blocked, so these contracts do not prove production OS isolation.

The HTTP listener now requires a registered immutable ledger approval and
validator, authenticates run/revision capability headers, and uses durable
request-ID reservations and cached receipts. Missing registration fails before
binding; the old standalone CLI cannot bypass the ledger. A process-held lease
prevents simultaneous servers from recovering live reservations. Client journal
metadata is fsynced before send, retries are disabled, and both HTTP clients
have explicit lifetime ownership. Client records remain temporary controller
state; cross-run recovery, trusted rate/tokenizer provisioning, run closure and
business-wallet reconciliation are still release gates.

Real `ChatOpenAI.invoke` ran against localhost with a synthetic provider in the
same Slurm job: one provider invocation, a settled ledger row linked to the
journal ID, no prompt/capability stored in the journal, and both clients closed
once. Versions: langchain-openai 0.3.35, openai 2.54.0, httpx 0.28.1 and
langchain-core 0.3.86. This is SDK serialization/HTTP/ledger evidence, **not an
external model call or validation of real provider prices**. The separately
hashed harness is `3d6e95e56f1665ace1c653746f7ea2d23cd03f0c792d56c0383ef04483ec925a`.
Receipts, harness and logs are under `model-http-ledger/` in the integration
evidence directory. Later documentation/evidence additions do not change the
tested Python bytes; any later LLM optimization needs its own validation.

## Tencent fixed-tool checks and BioAgent LLM changes

The confirmed production target remains Lighthouse `lhins-qjfyga9u`,
`ap-shanghai`, public address `1.117.65.211`, domain `https://bioagent.cloud`.
The observed application checkout is `12c8a97ce86301ca165bd595ad12111bfcb3ea3a`;
this round has not deployed the integration branch or enabled production A1.
The existing Next build was not independently bound to that checkout commit.
At 18:32 Asia/Shanghai, public home/login returned 200 and unauthenticated
wallet access returned 401. Authenticated scientific submission and delivery
remain unverified on the production service.

After explicit user approval, a separate non-login check identity and static
one-shot unit were installed with CPUQuota100%, MemoryMax384MiB, no swap,
Tasks64 and a180-second start timeout. Only its cgroup subtree is delegated.
The first fixed EcoRI probe at pinned worker commit `c0465ef9` failed with
`sandbox_tool_failed`; child CPU/memory/pids limit readbacks and complete
cgroup cleanup were observed. The result was not treated as acceptance.

A separately approved diagnostic rerun changed only the probe and manifest,
archiving the first result without deleting it. Its manifest is
`f0ca4a5e78e1f34490dcce0ad58ad4ccd145a7f3e16591804cfb240139dc27e6`.
It captured the precise failure: `bwrap: loopback: Failed to create NETLINK_ROUTE
socket: Address family not supported by protocol`. The check unit allowed only
AF_UNIX; bwrap needs AF_NETLINK for its isolated network setup. This is a concrete
startup blocker, not proof that all later isolation checks would pass. Both
attempts removed their run cgroups; both production services remained active.
AppArmor has not been changed. Any unit security-policy amendment and another
start require their own approval. These small probes do not run R or a model.

BioAgent chat now checks HTTP status and response shape, redacts transport and
abort errors to stable codes, disables redirects, and allows one plain-chat
fallback only for an explicit400/422 unsupported-tools capability response.
Timeouts, connection errors, rate limits,5xx and malformed replies are never
silently resent. The official DeepSeek **tool-chat** path explicitly disables
thinking because its persisted conversation history contains content, not
provider reasoning state. Plain chat, the classifier, revision calls, other
provider endpoints and the independently brokered A1 strategy are unchanged.
Proxy endpoints with thinking enabled are not certified by this change.
See the provider's [thinking/tool-history contract](https://api-docs.deepseek.com/guides/thinking_mode/).

Local model HTTP and related chat/tool integration tests passed45/45; after
adding explicit `tool_calls:null` compatibility, the HTTP suite passed24/24.
The data-tool test now creates and closes its own temporary SQLite database;
its final run requires no ad-hoc preload workaround. This JavaScript change is
not covered by the preceding Tianhe Python snapshot.

The user subsequently authorized external model calls. Two configuration
preflight attempts stopped before any model HTTP request. Read-only inspection
then identified the actual application configuration: `deepseek-flash` using
an existing `LLM_API_KEY`. The bounded live probe made exactly two official
DeepSeek requests: the Biomni-style ChatOpenAI arithmetic call used54 input+
32 output=86 tokens and returned the correct answer; the BioAgent HTTP tool
request used350 total tokens and returned the expected function/arguments.
Each allowed at most256 output tokens, no retry or automatic fallback; no tool
was executed. The SDK's sync/async clients closed. The key stayed on the host
and no production configuration or user wallet was changed. These are operator
diagnostics, not production billing-path or end-to-end A1 acceptance. The live
helper predates only the later null-tool-calls compatibility guard, which was
validated locally. The two different tiny prompts are not a model-quality
comparison, cost-savings measurement or full price reconciliation.

After a further explicit security approval, the check unit's single
RestrictAddressFamilies line was changed to `AF_UNIX AF_NETLINK` (unit SHA-256
`1e6f92dc0978a4ed24f9163200dcf9384f6485894f160e87b901933e75c3546b`).
Two runner guard attempts stopped before `systemctl start`: one because empty
capability properties were omitted by `systemctl show`, one because a repeated
reset-failed targeted an already unloaded inactive unit. Reading with `--all`
and omitting the redundant reset preserved the strict guards. The authorized
single actual check then progressed past socket creation but remained blocked:
`bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted`. It removed its
run cgroup and verified the r2/r3 archived evidence hashes and permissions.
The checked-in unit includes the approved AF_NETLINK line; its revised static
test passed6/6 locally and postdates the Tianhe snapshot. This change does not
permit AF_INET/AF_INET6 or change the private network, capability sets or limits.
Host policy inspection found `audit deny capability` in `unprivileged_userns`;
the earlier audit log showed a profile transition but no successful namespace
startup. No persistent or global AppArmor policy was changed. In the later
explicitly approved r4 one-shot check, the exact private profile loaded and the
helper progressed past loopback, but the fixed-tool check failed at the proc
mount (`bwrap: Can't mount proc on /newroot/proc: Operation not permitted`).
The runner's `finally` cleanup and independent postcheck confirmed the profile
label and canonical profile file were absent and the run cgroup was removed.
The check service had `MainPID=0`; both production services remained active. The
read-only kernel receipt records the matching profile load/remove events. Run
invocation `inv-2ad88t00ib` and postcheck `inv-1ad88xg2k7` produced result SHA-256
`998877118d274bb7421dd98300acdc0ba0e03212a79c0a894783d324c43cd84f`. That r4
attempt remained blocked at procfs setup; the subsequent no-proc compatibility
result below is a separate, narrower check.
At 20:09 Shanghai, separate public health checks returned `/` and `/login` 200
and `/api/wallet` 401; no authenticated core flow or deployment change was
included. Sanitized receipts, the transfer/hash manifests, and non-executable
sanitized runner copies are in
[`evidence/launch-integration-20261026/tencent-isolation-check/userns-r4`](evidence/launch-integration-20261026/tencent-isolation-check/userns-r4/).
The evidence manifest records original and sanitized-copy hashes; machine-id
digest values are omitted, and the original receipts remain in local outputs.

### No-proc fixed-tool check

The first no-proc r5 runner did not start the target unit. Its profile loader
derived the misnamed `biogenius-isolation-check-c0465ef9` path from the unit
name, while the start guard checked the canonical
`biogenius-isocheck-c0465ef9` path; the guard raised `FileNotFoundError` before
`systemctl start`. Run invocation `inv-0ad9jh0jgg` exited 2. Cleanup invocation
`inv-1ad9mqg2sm` archived the exact misnamed profile file and confirmed that no
profile label remained. The r5 runner restored the prior probe, manifest and
environment, retained the r4 result guard and stopped the target unit.

R6 retained the r5 probe and source manifest byte-for-byte. It pins the
canonical profile path consistently, guards both canonical and formerly
misnamed paths against existing or dangling entries, and uses new r6 runner,
stage and archive paths. The two stage operations succeeded. Their inner
status strings still say `noproc_r5_staged_not_executed`; the outer invocation
status and versioned target paths identify these as r6 staging receipts.

The bounded r6 check and independent postcheck succeeded: run
`inv-2ad9t50hp7`, inspect `inv-0ad9ta0j4e`, result SHA-256
`d60d2f2b83ea5ca726aa6552b176f3c03212aa02c3837d2750de8d2da77e86b9`. The
fixed `find_restriction_sites` call returned EcoRI sites `[2]` for `GAATTC`;
the preserved provenance reports Biopython 1.88,
`reviewed-upstream-function-child`, and the locked source SHA-256. The wrapper
ran once, changed only the unique `--proc /proc` token to `--dir`, preserved
the remaining argv and second return object, then restored the backend
function. The child exited 0 with empty stderr; the cgroup readbacks showed
`populated 0` and `frozen 0` before removal. Postcheck verified the r4 result
was preserved, the r6 result was separately archived, the no-rerun result
guard remained present, probe/manifest/environment were restored, the unit
was unchanged, profile labels/files and the run cgroup were absent, and both
production services were active.

The independent receipt/source validator passed all 59 checks with no
failures. Its `r6_result_sha256` detail is the tool stdout SHA-256
`348d5ecbcc7c86f7398da25d5c125ff8f66504d0a50da5757c59146f117cb1a6`, not the
result-file SHA-256 above; the result file SHA-256 is
`d60d2f2b83ea5ca726aa6552b176f3c03212aa02c3837d2750de8d2da77e86b9`.
A separate production-check receipt reports a clean tracked checkout at
`12c8a97ce86301ca165bd595ad12111bfcb3ea3a` and build ID
`Msqnju_LRI03hGeMsapzx`; that build ID was not independently bound to the
commit, and the check did not deploy it. Public health checks returned `/`
and `/login` 200 and `/api/wallet` 401; no authenticated core flow was tested,
and deployment was unchanged.

This verifies one fixed-tool no-proc-mount compatibility path. It does not
prove the child had an empty `/proc`: the bounded read-only mountinfo captured
in the service namespace includes `/proc` and submounts, and is not an
in-child mount inspection. It does not validate general A1 or R execution,
billing/accounting, or an independent disk quota. No production backend or
unit code was changed. Sanitized r5/r6 receipts, the non-deployment r6
`probe.py` and `source-manifest.json`, the exact profile-path test, and r6
transfer manifest are in
[`evidence/launch-integration-20261026/tencent-isolation-check/noproc-r5-r6`](evidence/launch-integration-20261026/tencent-isolation-check/noproc-r5-r6/);
the validator, production-check and public-health receipts are included there.
The r6 source copies are in `r6-source/`; source/copy hash deltas are in the
folder's sanitization manifest.

The final local Next production build and its TypeScript phase passed using
Node22 on Windows with test-mode external-service suppression. It is not a
deployed Linux release or an authenticated core-user-flow acceptance.

## Follow-up cancellation and retry checks

The data-summary SDK now explicitly disables implicit retries. Summary and
revision requests receive the caller's cancellation signal, including ordinary
chat POST and file-inspection routes. Revision requests reject redirects and
retain their existing 20-second timeout through response-body parsing. User
cancellation returns a stable error rather than a deterministic revision
fallback. A concurrent, reviewed summary fix preserves known usage from a
completed first attempt when its grounding repair fails; it does not estimate
usage for the failed request. The pricing formula and wallet implementation
remain unchanged, but the returned fee on that failure path is now retained.

Local Node22 verification passed 38 model HTTP/cancellation/data-tool tests and
TypeScript checking. The five leaf cancellation cases cover pre-cancelled requests, exactly one
send on a retryable 503, cancellation during the SDK call, cancellation after
headers, and a stalled revision body timing out without resending. An engine
integration case additionally cancels the classifier and verifies there is no
second model call or new analysis plan. Classifier/chat catches now propagate
user cancellation rather than falling through to rule-based drafting. All provider
responses were mocked; no external model was called. These checks postdate the
earlier production build and Tianhe source snapshot. Logs are in
`evidence/launch-integration-20261026/llm-optimization/cancellation-integration-tests.log`
and `cancellation-tsc.log` in that directory.

After integrating the concurrent known-usage preservation fix, all 11 summary
usage/cancellation tests passed, including failed repair, successful repair,
two rejected completions, missing usage, and cancellation during repair.
The subsequent TypeScript check also passed; `summary-usage-tests.log` records
this later scope. No production service or external model was used.

Billing gaps remain: classifier/revision usage and earlier successful chat calls
before a later failure are not consistently accounted for; cancellation still
lacks durable recording of prior known usage. The Biomni ledger has not been reconciled with business
wallet settlement. These are release blockers, not evidence of zero provider
cost on failed or cancelled work.

## Subsequent launch acceptance — still not accepted

The user selected the platform-cost policy: existing product charges stay in
place; model costs are recorded separately and borne by the platform, without
additional wallet or organization debits. This supersedes the proposed
provider-cost-to-wallet bridge above. Trusted run/job registration, verified
token limits/rate snapshots, durable costs and unknown-outcome handling remain
unfinished; this policy decision is not implementation evidence.

Authenticated production API checks passed login, identity, wallet, project and
conversation access. A 37-byte synthetic FASTA was uploaded via the direct-file
endpoint, downloaded with matching SHA-256, refused without authentication, and
deleted. An initial chunk request for the direct-upload strategy was correctly
rejected; its empty upload-session record was retained. No scientific task,
model settlement, payment, browser UI or release deployment was exercised.
The pre-upload wallet value was not retained, so no before/after balance
assertion is made.

The checks exposed a production logout defect: a Bearer-authenticated logout
returned 200 but the same token still resolved a user. Cookie logout revoked
that test session, confirmed by a subsequent 401. The candidate now uses the
same credential selector for authentication and logout, preserving header and
cookie precedence. Five private-database Node22 tests pass, including persisted
signed tokens and preserving a different session. This does not resolve the
existing cross-instance signed-token revocation/absent-row policy.

The fixed-tool backend now has an explicit operator-only proc mode, defaulting
to private proc. The optional directory mode is refused for A1; no automatic
fallback exists. Before accepting fixed-tool requests the listener runs a
bounded real EcoRI probe and checks the locked result/provenance. Any execution
or cleanup failure prevents startup. Static preflight explicitly reports that
execution is not verified. The 35 Windows sandbox/startup/RPC tests pass, but
these mocks and local checks are not Linux isolation evidence. No production
unit, profile, environment or enable flag was changed.

Tencent readback `inv-2adbnmgeb7` found the application and gateway active with
HTTP 200, about 1.21 GiB available memory on the 2 GiB instance, and no A1 worker
URL configured. The local Windows machine has about 16 GiB/12 logical CPUs,
but only about 1–2 GiB free during inspection. WSL status timed out; Docker's
Linux engine was unavailable with a socket-initialization error. Recovery did
not move its runtime directory or delete data: active-process guards refused
both attempts. Local Linux execution remains unverified.

The corrected diagnostic wrapper captures DESeq2 coefficients through
`coef(dds)` and `coef(dds, SE=TRUE)` without changing the baseline analysis or
thresholds. Its hashes and inputs were verified before submitting Tianhe job
**6459746**, requesting 1 CPU, 4 GiB and 15 minutes. It remains **PENDING** in
the recorded snapshot, with no new numerical result. Strict ARM/x86 comparison
therefore remains failed. Deployment, same-SHA Linux acceptance, platform-cost
registration and authenticated scientific completion/rollback remain open.

Receipts, diagnostic inputs and scoped test results are preserved in
[`release-readiness-r1/`](evidence/launch-integration-20261026/tencent-isolation-check/release-readiness-r1/).
The receipt identifies the tested files and their hashes against the base
commit, rather than claiming unrelated concurrent working-tree edits were
included. Earlier native Python and Node test-worker attempts did not complete;
the successful runs used bundled Python and direct Node22 `tsx` execution of
the same `node:test` cases.
