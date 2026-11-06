# Persistent R sessions on Tianhe (prototype)

Status: prototype in services/biomni-worker/tianhe_r_session.py plus
tianhe_r_session_supervisor.R, tested against Tianhe. It is wired into the chat
path only behind A1_TIANHE_R=1 and A1_TIANHE_R_PERSISTENT=1; both default off
and production does not enable them.

Isolation caveat: the per-session capability token is not a secret against the
shared Tianhe Slurm UID. It prevents accidental cross-session access and keeps
other cluster users out, but it cannot stop a hostile co-tenant that already
runs code or reads files as the same service account. Real tenant isolation
needs one Slurm account (or container/VM) per tenant, with the bridge
authenticated to it; see "Slurm-account limitation" below.

## Why

The per-job bridge runs every R block in a fresh Rscript --vanilla process.
State (variables, loaded packages, options) never carries over, which is not
how users expect a chat REPL to behave. This prototype keeps one R process
alive inside one long-lived yhbatch allocation and serves blocks through a
small request/response protocol.

## Transport: what actually works on this cluster

The worker host and the compute node share a filesystem (Lustre on Tianhe,
stat -f -c %T reports "lustre") but no network namespace. The obvious
FIFO/socket designs were checked first:

| option | result |
| --- | --- |
| named FIFO on the shared filesystem | **not usable.** mkfifo succeeds (metadata only), but a FIFO opened on the login node never connected to the reader on cn6161. In probe job 7287093 the reader timed out after 120 s (rc=124) and the login writer stayed blocked in open(); it had to be killed. A blocked FIFO open can sit in uninterruptible sleep, so this is also a hang risk, not just an error. |
| Unix domain socket | host-local by definition. The socket inode is visible through the shared filesystem, but connect() from another host is not meaningful. |
| TCP socket on the compute node | address is allocation-specific and usually firewalled; needs a login-node relay (ssh -L) and login-to-compute reachability. Not assumed here. |
| filesystem mailbox with polling | **used.** Works on any shared filesystem, needs no inbound network, survives a worker restart, and leaves the protocol state inspectable on disk. |

So the implementation keeps the FIFO/socket idea only inside the compute node
conceptually; the cross-node channel is a filesystem mailbox. This is the main
design constraint to revisit if the network policy ever allows a relay.

## Protocol

One session directory on the shared filesystem:

    <root>/<sessionId>/
      run.sh                 #SBATCH job (submitted once)
      supervisor.R           persistent R loop
      requests/<id>.R        code written by the bridge
      requests/<id>.meta     first line: per-request timeout seconds
      requests/<id>.ok       presence marker written last
      responses/<id>.body    A1R1 response, written atomically
      ready                  host/pid/R version, written once at startup
      heartbeat              "<epoch> <idle|busy>", every poll (1 s)
      state                  "<reason> <epoch>" written on exit
      session.json           bridge-owned registry (job id, node, limits)
      job.out / job.err / exit-code / setup.log

The bridge writes .meta, then .R, then .ok; the supervisor only takes a
request whose .ok exists, so a partial upload is never evaluated. Responses are
written to .body.tmp and renamed. The supervisor removes the request files.

A1R1 response (length-prefixed, so no JSON quoting is needed in R):

    A1R1
    id=<request id>
    ok=0|1
    exit=<0|1>
    timedout=0|1
    text=<bytes>
    stderr=<bytes>

    <text bytes><stderr bytes>

The bridge validates every length and rejects a short or malformed body as
tianhe_r_session_protocol_invalid.

## Lifecycle

    start()    tar {run.sh, supervisor.R} to the login node, yhbatch run.sh,
               poll ready/state/job state until the startup deadline
    execute()  write a request, poll responses/<id>.body or state
    close()    write shutdown, wait for state or job exit, rm -rf the session dir
    cancel()   yhcancel and rm -rf
    attach()   re-read session.json, check state/job state/heartbeat

The supervisor evaluates each block in one environment and keeps running
across R errors (verified: stop('boom') returned exit 1 and the next block
still saw x). It exits on shutdown, idle timeout, or maximum lifetime; each
path writes state, and the shell trap writes the job exit code.

Timeouts, from the inside out:

| level | default | behaviour |
| --- | --- | --- |
| per-request R limit | 120 s | setTimeLimit in R; on expiry R raises, the response has timedout=1, the session continues |
| hard bridge deadline | request + 30 s | no response means R is stuck; the job is cancelled and the session closed (never reused) |
| idle timeout | 600 s | supervisor exits and the job ends when no request arrives |
| maximum lifetime | 3300 s | supervisor exits before the scheduler walltime; config rejects a lifetime >= walltime - 60 |
| scheduler walltime | 01:00:00 | final backstop |

## State guarantees

State is persistent **within one session** and lost when the session ends
(idle, lifetime, cancel, crash, preemption). The registry plus a running job
lets a restarted worker reattach without touching R, so a worker crash does
not lose state; a compute-node or session-end event does.

## Slurm feasibility and failure analysis

A long-lived process inside a batch allocation is standard and works here:
job 7287100 stayed alive across four separate requests. The hard constraints
are the allocation, not Slurm:

- The session cannot outlive the walltime. With a 01:00:00 walltime the
  supervisor exits at 3300 s; a longer chat needs a longer queue limit and a
  matching max lifetime.
- ft_test is a test partition and may be preempted/killed. Preemption or node
  failure loses the R process and its state; the bridge sees state/job gone and
  reports the session as not running.
- There is no process migration between nodes and no reattach to a killed job;
  recovery means a new session (and replay, see below).
- Batch jobs have no terminal/pty; sattach-style interaction is not available
  for this workflow, which is another reason the mailbox is used.
- A crashed worker leaves the job until idle timeout, then the supervisor
  exits and the directory remains until attach or a reaper cleans it.

If a persistent session is unacceptable for policy reasons, the alternative is
per-turn replay: record every accepted block plus a checkpoint (saveRDS of the
environment after each successful block, or replay of the assignment history)
and rebuild a fresh session from it. Replay is safe only for side-effect-free
code; it cannot reproduce file writes, random numbers, external state, or long
computations, and checkpoints can be large. The persistent process is the
better default while the allocation is healthy; replay is the fallback when it
is not.

## Evidence (2026-11-05, ln3 -> cn6196, ft_test, R 4.2.2)

Continuous session, job 7287100:

| block | result |
| --- | --- |
| x <- 41; cat('set') | completed, text "set", exitCode 0 |
| cat(x + 1) | completed, text "42" |
| stop('boom') | completed, exitCode 1, stderr "boom" |
| cat(x) | completed, text "41" (state survived the error) |
| close | shutdown, job ended, session directory removed |

Worker restart, job 7287102:

1. Worker A started the session and ran x <- 7; the process then called
   os._exit(0) without close().
2. Worker B (a new Python process) called PersistentRSession.attach and ran
   cat(x + 7) -> "14", then ls() -> "[1] \"x\"".
3. close() ended the job and removed the directory.

FIFO probe, job 7287093: mkfifo on Lustre succeeded, the compute-node reader
timed out after 120 s, and the login-node writer blocked in open() until it was
killed. This is why the mailbox design was chosen.

## Per-tenant isolation (prototype)

The mailbox now has both a filesystem contract and a per-session capability:

- **Tenant-scoped directory:** every session lives at
  <root>/<tenant>/<sessionId>. The tenant directory and session directory are
  created with umask 077 and an explicit chmod 700. The shared root should also
  be pre-created 0700 by the operator.
- **Capability token:** 32 random bytes (64 hex) are generated per session.
  Every request meta file starts with token=<token>; the supervisor compares it
  with A1_SESSION_TOKEN and, on a mismatch, deletes the request and appends to
  a rejected log without evaluating anything. The shutdown marker must carry
  the same token. The registry stores only tokenHash and tenant, never the raw
  token.
- **No clobbering:** start() refuses (tianhe_r_session_exists) to reuse the
  directory of a live session; attach() requires the tenant and token; close()
  and cancel() verify the token hash before writing shutdown or calling
  yhcancel, so an object that only knows the session id cannot stop it.
- **Chat binding:** one worker serves one tenant (A1_TIANHE_R_SESSION_TENANT is
  required when A1_TIANHE_R_PERSISTENT=1). The adapter keeps a token cache
  (A1_TIANHE_R_SESSION_TOKEN_STORE, a 0600 JSON file) so a restarted worker can
  reattach; without the store a restart starts a fresh session.

test_tianhe_r_tenant.py (16 tests) covers the 0700 staging command, tenant
paths, wrong-token attach/close/cancel, wrong tenant in the registry,
live-session start refusal, cross-tenant close being a no-op, same-tenant
session hijack refusal and reattach through the token store.

## Slurm-account limitation

The isolation above is application-level. The job and every bridge process run
as the same Tianhe service account, so:

- The token store, registry and 0600 files are readable by that account. A
  malicious tenant able to run code as the shared account could read another
  tenant's token, rm -rf its directory, or yhcancel its job.
- 0700 directories keep other cluster users out, not the shared account; the
  kernel has no per-tenant UID to enforce against.
- R code can read the shared root and any directory whose mode allows it.
- There is no per-tenant Slurm accounting or quota; one tenant can exhaust the
  partition or walltime.

Real tenant isolation needs one Slurm account (or container/VM) per tenant,
with the bridge authenticating the tenant to that account and never sharing
filesystem credentials. The token and directory contract remove accidental
cross-session access and protect against other cluster users; they are not a
security boundary against a hostile co-tenant on the same account. Keep
A1_TIANHE_R_PERSISTENT off until that account-level isolation exists.

## Configuration

Shared with the per-job bridge: A1_TIANHE_R_SSH_TARGET, A1_TIANHE_R_SSH_BINARY,
A1_TIANHE_R_SSH_IDENTITY, A1_TIANHE_R_SSH_CONNECT_TIMEOUT,
A1_TIANHE_R_COMMAND_TIMEOUT, A1_TIANHE_R_RSCRIPT, A1_TIANHE_R_ENV_SH,
A1_TIANHE_R_QUEUE.

Session-specific:

| variable | default |
| --- | --- |
| A1_TIANHE_R_SESSION_ROOT | /vol8/home/hnyy_lc/zhisheng-chat-r/sessions |
| A1_TIANHE_R_SESSION_TENANT | default (chat requires an explicit value) |
| A1_TIANHE_R_SESSION_TOKEN_STORE | empty (in-memory only) |
| A1_TIANHE_R_SESSION_WALLTIME | 01:00:00 |
| A1_TIANHE_R_SESSION_IDLE_TIMEOUT | 600 |
| A1_TIANHE_R_SESSION_MAX_LIFETIME | 3300 |
| A1_TIANHE_R_SESSION_STARTUP_TIMEOUT | 300 |
| A1_TIANHE_R_SESSION_REQUEST_TIMEOUT | 120 |
| A1_TIANHE_R_SESSION_RESPONSE_GRACE | 30 |
| A1_TIANHE_R_SESSION_SHUTDOWN_TIMEOUT | 30 |
| A1_TIANHE_R_SESSION_POLL_SECONDS | 1.0 |
| A1_TIANHE_R_SESSION_MAX_OUTPUT | 100000 |
| A1_TIANHE_R_SESSION_KEEP_SCRATCH | 0 |

## Chat wiring (flag-gated prototype, default off)

The chat server selects the R backend in build_r_executor():

| environment | language="r" backend |
| --- | --- |
| A1_TIANHE_R unset (default) | bwrap sandbox, unchanged |
| A1_TIANHE_R=1 | per-job yhbatch bridge |
| A1_TIANHE_R=1 and A1_TIANHE_R_PERSISTENT=1 | PersistentRChatExecutor (this module) |

Persistent-mode semantics:

- The chat session id is the Tianhe session id. The first R block attaches to
  an existing remote session, otherwise starts one.
- A live remote session is reattached after a worker restart, so R state
  survives a worker crash.
- An expired/closed/dead remote session is replaced by a new one; the
  observation carries sessionRestarted=true and previous variables are gone.
  The first block of a brand-new session starts normally and does not set the
  flag.
- A job that dies during a request is replaced once and the block is retried
  once.
- An unreachable cluster or invalid config raises tianhe_r_session_* and the
  HTTP bridge answers 503. There is no silent fallback to the per-job bridge:
  the state contracts differ and both need the same cluster.
- DELETE /v1/chat/a1/session/<id> closes both the bwrap session and the
  persistent R session (shutdown marker, wait, remove the directory). Server
  shutdown cancels remaining sessions (yhcancel + rm -rf) instead of waiting
  for a graceful close.

sessionRestarted is carried in the internal observation; the HTTP 200 body
still exposes only status/text.

Real chat-path smoke (2026-11-05, job 7287124): ChatSessions execute("r",
"x <- 41; cat('set')") -> completed "set", then execute("r", "cat(x + 1)") ->
completed "42" on the same job, then close() -> True; the job ended and the
session directory was removed.

Real isolation smoke (2026-11-05, job 7287134, cn6156, R 4.2.2, tenant
tenant-smoke): the tenant and session directories were both mode 700; x <- 41;
cat('set') returned "set"; a request written with token=000...0 was not
answered and its id appeared in rejected/ while cat(x + 1) still returned
"42"; a second session object with a wrong token calling close() raised
tianhe_r_session_token_mismatch; close() removed the session directory and left
the 0700 tenant directory.

## Safety: stop line for multi-tenant use

This is still a flag-gated prototype. The token and 0700 tenant directory stop
accidental cross-session access and other cluster users, but the shared Tianhe
service account cannot be a security boundary between tenants (see the Slurm
limitation above). Keep A1_TIANHE_R_PERSISTENT unset in production until each
tenant has its own Slurm account or container, the bridge authenticates the
tenant to that account, and quotas/accounting exist. The code is fail-closed
and opt-in on purpose.

## Tests

    python -B -S services/biomni-worker/test_tianhe_r_session.py

27 session tests with an in-memory FakeTransport and FakeClock: start/registry,
persistence across executes, error keeps the session and its state, cooperative
timeout keeps the session, hard timeout cancels and closes, cancellation and
close idempotence, startup timeout/gone job, attach after worker restart,
expired/dead/unknown/invalid registry, response framing and truncation,
configuration validation, and SSH command/staging construction. Responses are
built by a tiny fake R-like evaluator; the real R supervisor is covered by the
Tianhe smoke above.

test_tianhe_r_wiring.py adds 21 tests for backend selection (default off,
per-job, persistent, missing tenant, invalid config), routing in ChatSessions,
persistent close/close_all, attach after a worker restart,
restart-on-expired-session, retry-on-dead-job, startup failure mapping, and the
unchanged default path.

test_tianhe_r_tenant.py adds 16 cross-session tests: tenant-scoped paths,
0700 staging, token and tenant checks on attach/close/cancel, refusal to
start over a live session, cross-tenant close no-op, same-tenant hijack
refusal, registry tokenHash, and reattach through the 0600 token store.

## Remaining gaps

- Wiring is flag-gated only: no per-tenant auth, quota, or accounting.
- One in-flight request per session; a second request is not queued and there
  is no cancellation token for a running block.
- Each request costs three SSH writes plus polling; latency is roughly a few
  seconds even for instant code. A single round trip or a small relay would
  help.
- No streaming output and no artifacts/inputs.
- The cooperative R limit can leave partially mutated state; the hard deadline
  correctly closes the session instead of guessing.
- The token store and 0700 contract are only as strong as the shared Slurm
  account; the root directory should be pre-created with mode 700.
- No stale-directory reaper for a worker that crashes and never reattaches.
- No preemption/requeue test, no long-duration soak, no multi-session
  concurrency test.
- No per-block CPU/memory limit beyond the job cgroup and walltime.
