# Payment inbox and recovery staging

`src/lib/payments/recovery-inbox.mjs` is an isolated SQLite storage primitive for
verified-notification quarantine and recovery leases. It is not connected to
HTTP, an application worker, a provider ACK, or any financial writer. Its
caller must already have verified the notice and must provide a restricted,
durable evidence reference; this module neither verifies signatures nor
protects or stores the referenced evidence. Do not install it on production.

It records the canonical provider/mode/merchant/transaction identity; a
conflicting verified notice is retained separately, moves the case to conflict,
and invalidates its lease. It cannot arbitrate across separate SQLite databases,
legacy writers, Go ledgers or restored clones, and its identity is not a
financial claim. A lease token/version fences subsequent case updates; it cannot
fence an external call already made. No processing or payment completion follows
from acceptance. A caller must not ACK providers merely because this module
accepted a notice. There is no authentication, independent alerting, retention
policy, signature-key rotation or automated recovery process here.
Actor identity, clock, retry limits and evidence references come from a trusted
caller. Operation IDs prevent duplicate audit writes; lease and release calls
do not replay a prior response for a repeated operation ID.

Before activation, implement and review authenticated recovery, exact receipt
lookup and atomic finalization, durable evidence storage and audited operations,
operational dead-letter alerts, historical registry reconciliation, fencing of
all older writers, and isolated tests of real Prisma, Go, PostgreSQL and the
cross-store failure windows. The source hard-false live gate stays unchanged.

The `payment_snapshot_update` guard now rejects `paid` to any other state,
including historical rows with null currency; it does not populate history.
The migration accepts only the exact previously shipped v2 trigger definitions
and replaces them transactionally. Old code whose readiness checks require the
old definition will fail closed after this migration; rollbacks need a separate
reviewed procedure rather than running older application code against it.

Real service integration remains blocked: the namespace probe
`D:/codex-payment-real-it-20261102/evidence/diagprobe-7283187.log` observed an
extra interface after entering the attempted namespace, so loopback-only
isolation was not demonstrated. `pidonly-7283177.log` and `pidprobe-7283174.log`
record unsuccessful PID namespace attempts. The reviewed prototype
`D:/codex-payment-netns-runner-20261102/README.md` explains that process groups
cannot contain descendants which call setsid/setpgid; the proposed but
unimplemented PID approach is in `PID_MOUNT_DESIGN.md` in that directory. An
acceptable environment must independently demonstrate no external network
access (including filesystem/IPC bypasses relevant to this workload), and
scheduler- or cgroup-backed containment/cleanup of all descendants after
normal exit, timeout, and supervisor death. A site-approved equivalent with
verified evidence is acceptable. The integration runner intentionally refuses
to start until a boundary has been reviewed. Neither the Prisma-only preflight
nor offline SQLite tests establish the real end-to-end result.
