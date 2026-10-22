# T22 HPC Smoke — Evidence Log

Captured on the live on-prem Tianhe YH cluster, 2026-10-22 (GMT+8). Connection
details (gateway host/user, account name) are deliberately **redacted** here —
they are credentials, not evidence. Reproduce via the env vars in `README.md`.

## Environment observed

- Scheduler: **Slurm 22.05.3**
- Client tools present: `yhbatch`, `yhqueue`, `yhacct`, `yhcancel` (all FOUND)
- Account: trial group
- Partitions: `ft_test` (whole-node exclusive allocation), `mt_test`
- Storage: `/vol8` ~11 PB, 9% used
- **Missing**: singularity / apptainer, SIF images, `/public/ref_genomes`,
  `module` command → containerized RNA-seq path cannot run on this node today.
- History already contained real `COMPLETED(0:0)` and `FAILED(1:0, 2:0)` jobs.

## Corrections discovered while probing

1. `yhacct` puts `State` in **column 6** (an earlier draft read column 5, which
   is `AllocCPUS`). All four scripts use `awk 'NR>2{print $6}'`.
2. `ft_test` allocates a **whole node** (64 cores) even for `-N 1 -n 1`; adding
   `-c 1` does not shrink the reservation. Cost modeling must budget per-node
   (64 cores), not per-core.

## Results (four dimensions)

Live job ids (these are scheduler ids, not credentials):

| Dimension | Job | Final state | ExitCode | Evidence |
|---|---|---|---|---|
| success | 6235733 | COMPLETED | `0:0` | artifact `probe.out` = `exit0_probe_ok`; stdout `T22_SUCCESS cn6167` |
| failure | 6235742 | FAILED | `1:0` | stderr `T22_FAIL_probe` captured |
| cancel | 6235788 | CANCELLED | `0:15` | stderr `slurmstepd: JOB ... CANCELLED AT 04:46:11`; ran on `cn6158` |
| resume | (externalId = 6235788) | CANCELLED (re-read) | — | `yhqueue` shows **0** duplicate jobs → no double `yhbatch` |

## What this proves / does not prove

**Proves (L0 → L3 for the lifecycle subset):**
- Real submit → poll → terminal-state loop works against the live scheduler.
- Success / failure / cancel all reach correct terminal states with correct exit codes.
- Resume-by-externalId re-queries without re-submitting.

**Does NOT prove (T22 stays open):**
- Containerized RNA-seq real run (needs singularity/SIF/ref-genomes).
- Real usage / cost recovery through the Go control plane.
- Live crash-restart resume (the resume script is a deterministic simulation).
