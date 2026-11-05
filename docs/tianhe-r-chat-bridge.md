# Tianhe R bridge for the A1 chat path

## Why this exists

The strict A1 chat sandbox (A1SandboxSession) runs generated code inside bwrap
on GCP and mounts only trusted OS trees (/usr, /bin, /lib, /lib64) plus an
optional private R runtime. System/module R needs /etc/R/ldpaths and
/etc/alternatives; binding those inside the sandbox made the session hang, so
GCP R is deliberately fail-closed. R is a **Tianhe compute runtime**:
/vol8/appsoftware/R/R-4.2.2 exists on the login and compute nodes, and
pipelines/tianhe/env.sh + install-r-runtime.sh make it loadable on the compute
image.

services/biomni-worker/tianhe_r_bridge.py closes that gap: with A1_TIANHE_R=1
the chat bridge serves language="r" by submitting one small yhbatch job to
Tianhe instead of asking bwrap for a local R. Each block is a fresh R process
by default; A1_TIANHE_R_PERSISTENT=1 (with A1_TIANHE_R=1) switches to one
long-lived per-session R process. Both are opt-in and default off; see
docs/tianhe-r-persistent-r.md for the persistent mode and its multi-tenant
safety stop line.

## Topology

    Tencent Cloud chat
            |
            v
    GCP biomni-a1  a1_chat_server  --ssh-->  hnyy_lc@25.8.100.23 (ln3)
            |                                    |
            |                                    +-- yhbatch (queue ft_test)
            |                                            |
            |                                            v
            |                                    compute node:
            |                                    env.sh + Rscript 4.2.2
            v
      ChatSessions (python/bash still bwrap)

The worker needs outbound SSH to the Tianhe login node. Point
A1_TIANHE_R_SSH_TARGET at an ~/.ssh/config alias when a proxy or non-default
port is required; the bridge only invokes the ssh binary and never stores a
password.

## Activation

Off by default. Add to the chat service environment
(a1-chat.service.example) and restart:

    A1_TIANHE_R=1

Optional overrides (all have deployed defaults):

| Variable | Default | Meaning |
| --- | --- | --- |
| A1_TIANHE_R_SSH_TARGET | hnyy_lc@25.8.100.23 | ssh destination |
| A1_TIANHE_R_SSH_BINARY | ssh | ssh client path |
| A1_TIANHE_R_SSH_IDENTITY | unset | identity file passed as -i |
| A1_TIANHE_R_SSH_CONNECT_TIMEOUT | 20 | seconds |
| A1_TIANHE_R_COMMAND_TIMEOUT | 60 | per-ssh-command seconds |
| A1_TIANHE_R_SCRATCH_ROOT | /vol8/home/hnyy_lc/zhisheng-chat-r | per-session scratch parent |
| A1_TIANHE_R_RSCRIPT | /vol8/appsoftware/R/R-4.2.2/bin/Rscript | remote Rscript |
| A1_TIANHE_R_ENV_SH | /vol8/home/hnyy_lc/biogenius-agent/pipelines/tianhe/env.sh | sourced by the job |
| A1_TIANHE_R_QUEUE | ft_test | yhbatch partition |
| A1_TIANHE_R_WALLTIME | 00:10:00 | scheduler wall limit |
| A1_TIANHE_R_TIMEOUT_SECONDS | 300 | poll deadline ceiling (1..3600) |
| A1_TIANHE_R_POLL_SECONDS | 2 | poll interval (0.05..60) |
| A1_TIANHE_R_MAX_OUTPUT_CHARS | 100000 | per-stream output cap |
| A1_TIANHE_R_KEEP_SCRATCH | 0 | 1 keeps the job directory |

Login-node prerequisites: yhbatch/yhqueue/yhcancel, tar, Rscript, the deployed
env.sh and the libraries staged by install-r-runtime.sh. Startup fails
(tianhe_r_config_invalid) rather than running with a malformed configuration; a
missing R, unreachable login node, or failed submit returns "unavailable" and
never falls back to a local R.

## One R block, one job

1. "test -x <Rscript>" over SSH (fail-closed probe).
2. Create <scratch>/<sessionId>/<uuid>/ and stage job.R + run.sh with a tar
   stream over one SSH call.
3. "yhbatch run.sh" (#SBATCH carries queue, walltime, job name, stdout.log /
   stderr.log and -D).
4. Poll until the exit-code marker appears or "yhqueue -h -j <id> -o %T" has
   reported the job absent three times for at least five seconds.
5. Read stdout.log, stderr.log and exit-code (bounded), then remove the job
   directory unless A1_TIANHE_R_KEEP_SCRATCH=1.
6. On deadline: "yhcancel <id>", read what exists, report timeout.

run.sh sources env.sh, calls tianhe_activate_envs (with "set +u": conda
activation hooks reference optional variables), runs
"Rscript --vanilla job.R" and writes the exit status through an EXIT trap. A
job killed before the trap runs is reported as "failed", never as a success.

## Observation shape

TianheRBridge.execute returns:

    {"status": "completed", "text": "42", "exitCode": 0,
     "jobId": "7287076", "stderr": "..."}

| status | meaning |
| --- | --- |
| completed | job ran; exitCode is R's status (non-zero included, matching A1SandboxSession) |
| timeout | poll deadline hit; job cancelled; exitCode null |
| unavailable | R missing, SSH/scheduler unreachable, submit or read failed; jobId null |
| failed | scheduler lost the job before it wrote exit-code |

TianheRChatExecutor maps those to the ChatSessions contract: a completed
observation is returned, everything else raises tianhe_r_timeout /
tianhe_r_unavailable / tianhe_r_job_failed, which the HTTP bridge reports as
503 with that code. status/text reach the caller today; exitCode/jobId are
carried in the observation but the HTTP 200 body is unchanged
({"status":"completed","text":...}).

## R state is per job, not persistent

Each <execute> block runs in a **fresh** "Rscript --vanilla" process on a
compute node. Variables, loaded packages, options and files in the working
directory do not survive into the next block. The per-session directory is only
a stable parent for job directories, not a session workspace.

Verified on Tianhe on 2026-11-05: job 7287078 ran "x <- 41; cat('set')"; the
next job, 7287079, ran "cat(x + 1)" and failed with "object 'x' not found".
Chat prompts must therefore make R blocks self-contained and re-load packages
every time.

## Trust boundary

The staged R code runs as the Tianhe service account on a compute node, not
inside bwrap/cgroup. It can read that account's home and scratch trees and is
bounded only by the operator-chosen account, partition and walltime. The GCP
credentials are not present there. Treat R output as untrusted exactly like
sandbox output, and do not expose this path to untrusted tenants until the
Tianhe-side isolation story is decided.

## Tests

    python -B -S services/biomni-worker/test_tianhe_r_bridge.py

26 tests with an injectable FakeSubmitter + FakeClock cover success, non-zero
exit, timeout (cancel + partial output), missing R, unreachable SSH, submit
failure, scheduler loss, output truncation, request validation, tar staging /
command construction via a fake SSH runner, the environment gate and the
ChatSessions routing (including the unchanged default path). Existing
test_a1_chat_sessions.py and test_a1_chat_server.py still pass.

## Real smoke (2026-11-05, ln3, ft_test, R 4.2.2)

| job | block | result |
| --- | --- | --- |
| 7287076 | cat(40 + 2) | completed, text 42, exitCode 0 |
| 7287077 | stop('boom') | completed, exitCode 1, stderr "Error: boom" |
| 7287078 | x <- 41; cat('set') | completed, text set, exitCode 0 |
| 7287079 | cat(x + 1) | completed, exitCode 1, "object 'x' not found" (per-job state) |

Non-fatal "Setting LC_* failed" warnings appear in stderr on the compute image,
as documented for the existing Tianhe R path. Scratch directories were removed
by the bridge; the kept probe directories were deleted manually.

## Remaining gaps

- No artifact or input transfer: only captured text/stderr crosses the bridge.
- No persistent R session, no shared workspace between blocks.
- R calls bypass the chat session's maxToolCalls budget and cgroup CPU/memory
  limits; only the queue, walltime and poll deadline bound them.
- The HTTP 200 body still exposes only text, not exitCode/jobId.
- A worker restart loses the job id of an in-flight R job (no reattach/resume).
- Job-id parsing assumes sbatch-compatible output; unexpected scheduler text
  fails the submit closed (tianhe_r_submit_failed).
- No retry or queue-migration logic; a full/closed partition surfaces as a
  submit failure.
