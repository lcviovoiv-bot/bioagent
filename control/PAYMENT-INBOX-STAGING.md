# Payment recovery status

The staged signed-notification and receipt-only recovery chain is now connected
to a live callback quarantine route and a separately authenticated internal
recovery endpoint. See `PAYMENT-RECOVERY-INTEGRATION.md` for the exact scope,
configuration, safe deployment requirements and remaining blockers. The live
callback commits encrypted evidence and an inbox case, then returns HTTP 503;
it does not ACK or credit funds. The recovery endpoint remains blocked by the
hard-false live gate. No production rollout or real payment is authorized here.

The paid-order guard rejects `paid` to any other state, including historical
rows with null currency; it never fills missing historical currency. The
migration only accepts exact previously shipped v2 trigger definitions and
replaces them transactionally. Old application code whose readiness checks
require the old definition will fail closed; rollback needs a separately reviewed
procedure.

Real service integration remains blocked: network probe
`D:/codex-payment-real-it-20261102/evidence/diagprobe-7283187.log` observed an
extra interface after entering the attempted namespace, so loopback-only
isolation was not demonstrated. `pidonly-7283177.log` and `pidprobe-7283174.log`
record unsuccessful PID namespace attempts. The reviewed prototype
`D:/codex-payment-netns-runner-20261102/README.md` explains that process groups
cannot contain descendants which call setsid/setpgid; the proposed but
unimplemented PID approach is in `PID_MOUNT_DESIGN.md` in that directory. An
acceptable environment must independently demonstrate no external network
access (including relevant filesystem/IPC bypasses) and scheduler- or
cgroup-backed containment and cleanup of all descendants after normal exit,
timeout and supervisor death. A site-approved equivalent with verified evidence
is acceptable. The integration runner intentionally refuses to start until a
boundary has been reviewed. Prisma-only preflight and offline SQLite tests do
not establish the real end-to-end result.
