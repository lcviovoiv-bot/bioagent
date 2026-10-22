# HPC Smoke Scripts (T22)

Minimal, **fail-closed** bash probes for the on-prem Tianhe YH cluster, covering
the four lifecycle dimensions required by task T22 (real HPC success / failure /
cancel / resume verification):

| Script | Path | Expects |
|---|---|---|
| success | `smoke_success.sh` | job COMPLETED exit `0:0`, artifact recovered + sha256 verified |
| failure | `smoke_fail.sh` | job FAILED exit `1:0` |
| cancel | `smoke_cancel.sh` | job CANCELLED after `yhcancel`, no running descendants |
| resume | `smoke_resume.sh` | recover externalId from `submitted.json`, query only (never re-submits) |

Shared helpers live in `lib.sh`.

## Why bash + no container

The target login node has **no singularity/apptainer, no SIF images, and no
`/public/ref_genomes`**, so the containerized RNA-seq path
(`pipelines/submit_rna_seq.yhbatch.sh`) cannot run there today. These probes use
pure-bash jobs so the submit → poll → terminal-state → settle loop can still be
exercised end-to-end.

## Environment

All connection details come from env; nothing is hard-coded. All remote
commands are invoked by **name only** (`ssh`, `scp`, `yhbatch`, `yhqueue`,
`yhacct`, `yhcancel`), so the tests can inject fakes via `PATH` to assert real
exit codes.

| Variable | Meaning | Required |
|---|---|---|
| `HPC_SMOKE_GATEWAY_HOST` | SSH gateway (login node) | to submit |
| `HPC_SMOKE_GATEWAY_USER` | SSH user | to submit |
| `HPC_SMOKE_ACCOUNT` | billing account | to submit |
| `HPC_SMOKE_QUEUE` | Slurm/YH partition | to submit |
| `HPC_SMOKE_RUN_ID` | unique run id (auto-generated if unset) | no |
| `HPC_SMOKE_LOCAL_ROOT` | local run dir root | no (default `mktemp -d`) |
| `HPC_SMOKE_REMOTE_ROOT` | remote run dir root | no (default `$HOME/hpc-smoke-runs`) |
| `HPC_SMOKE_POLL_SECONDS` | poll interval (s) | no (default `10`) |
| `HPC_SMOKE_POLL_MAX` | poll attempts before timeout | no (default `60`) |
| `HPC_SMOKE_SUBMITTED_JSON` | explicit `submitted.json` path (resume) | no |
| `BIOGENIUS_HPC_BUDGET_AUTHORIZED` | `1` to actually submit | **gate** |

## Safety (fail-closed)

- Every submit script defaults to **dry-run**: prints the command it *would* run
  and exits 0, **without writing any dir / SSHing / submitting**, when
  `BIOGENIUS_HPC_BUDGET_AUTHORIZED != 1`.
- `queue` / `account` / gateway `host` / `user` are validated as **safe tokens**
  (only `[A-Za-z0-9_.:+-]`). Values containing spaces / quotes / newlines /
  shell metacharacters are rejected before any command runs (injection guard).
- Terminal state is **explicitly asserted**: a `success` probe that observes
  `FAILED`/`CANCELLED`/timeout exits non-zero (never masked by a trailing
  `tail`). A `fail` probe that observes `COMPLETED` exits non-zero. `ssh`/`scp`/
  `yhbatch` failures and unparseable job ids all exit non-zero.
- Outputs are staged to a **unique per-run directory** (`HPC_SMOKE_REMOTE_ROOT`/
  `<runId>`), never hard-coded `$HOME`. The artifact is **downloaded back** and
  its content + sha256 verified before success is reported.
- `submit` **atomically persists** `submitted.json` (tmp + `mv`) immediately
  after a successful `yhbatch`. `resume` reads it and **only queries** the
  terminal state — it never re-submits.
- `yhacct` column note: **State is column 6**, ExitCode is column 7 (column 5 is
  `AllocCPUS`, an earlier mis-read that is now corrected).

## Tests

`tests/hpc-smoke.test.ts` drives all four scripts against injected fakes
(`ssh`/`scp`/`yhbatch`/`yhqueue`/`yhacct`/`yhcancel`), asserting real exit codes
for: dry-run, invalid-token rejection, terminal-state mismatch, timeout,
artifact missing/mismatch, cancel-while-still-running, and resume-read-only.

Run from the repo root:

```
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/hpc-smoke.test.ts
```

## One-time real verification (already performed on the live cluster)

On 2026-10-22 the following were observed on the live login node (Slurm 22.05.3,
account `trial`, partition `ft_test`):

- **success**: job COMPLETED, ExitCode `0:0`, artifact `probe.out` recovered.
- **failure**: job FAILED, ExitCode `1:0`, stderr captured.
- **cancel**: job CANCELLED `0:15` after `yhcancel`; stderr shows
  `slurmstepd: ... CANCELLED`.
- **resume**: re-queried by persisted `externalId`; `yhqueue` confirmed zero
  duplicate jobs (no double `yhbatch`).

Evidence (job ids, exact hashes, raw `yhacct` fields) is in `EVIDENCE.md`.

## Not yet verified (T22 remains open)

- Containerized RNA-seq real run (needs singularity/SIF/ref-genomes).
- Real usage / cost recovery through the Go control plane.
- Full `restart → resume` under process death (the resume script is a
  deterministic re-query, not a live crash test).
