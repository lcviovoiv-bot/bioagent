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
  not an executed test failure. Resolve billing/limits or restore a suitable
  runner, then rerun final CI; do not mark the candidate merge-ready meanwhile.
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
