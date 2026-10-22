# HPC Smoke Scripts (T22)

Minimal, **fail-closed** bash probes for the on-prem Tianhe YH cluster, covering
the four lifecycle dimensions required by task T22 (real HPC success / failure /
cancel / resume verification):

| Script | Path | Expects |
|---|---|---|
| success | `smoke_success.sh` | job COMPLETED exit 0, recoverable artifact |
| failure | `smoke_fail.sh` | job FAILED exit 1:0 |
| cancel | `smoke_cancel.sh` | job CANCELLED after `yhcancel` |
| resume | `smoke_resume.sh` | recover externalId, query only (never re-submits) |

## Why bash + no container

The target login node has **no singularity/apptainer, no SIF images, and no
`/public/ref_genomes`**, so the containerized RNA-seq path
(`pipelines/submit_rna_seq.yhbatch.sh`) cannot run there today. These probes use
pure-bash jobs so the submit → poll → terminal-state → settle loop can still be
exercised end-to-end.

## Environment

All connection details come from env; nothing is hard-coded.

| Variable | Meaning | Required |
|---|---|---|
| `HPC_SMOKE_GATEWAY_HOST` | SSH gateway (login node) `host[:port]` | to submit |
| `HPC_SMOKE_GATEWAY_USER` | SSH user | to submit |
| `HPC_SMOKE_ACCOUNT` | billing account | to submit |
| `HPC_SMOKE_QUEUE` | Slurm/YH partition | to submit |
| `HPC_SMOKE_OUT` | remote output dir | no (default `$HOME/hpc-smoke/<path>`) |
| `HPC_SMOKE_STATE_DIR` | resume state dir | no |
| `BIOGENIUS_HPC_BUDGET_AUTHORIZED` | `1` to actually submit | **gate** |

## Safety

- Every script defaults to **dry-run** and prints the command it *would* run.
- Real submission happens only when `BIOGENIUS_HPC_BUDGET_AUTHORIZED=1`.
- The budget gate is the same fail-closed switch the platform uses
  (`EXPLICIT_HPC_BUDGET`), so the probe cannot silently spend money.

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
  deterministic simulation, not a live crash test).
