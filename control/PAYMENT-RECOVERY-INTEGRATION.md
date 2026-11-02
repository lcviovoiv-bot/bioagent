# Payment notification and recovery integration

Live callback processing verifies the provider signature, captures the original
body and required signature headers, encrypts them with AES-256-GCM, and commits
the ciphertext, inbox case and audit on the same SQLite connection. The actual
callback handler returns retryable HTTP 503 after acceptance: the recovery and
alert path has not been proven against real services, so acceptance is not an
ACK or a credit. Sandbox callbacks retain their existing behavior. Verification
uses currently configured merchant profiles; historical profile/key rotation
is not yet implemented.

The internal `POST /api/internal/payments/recover` accepts only `caseId` and
`operationId`, and requires its dedicated bearer service token. The endpoint
checks the hard-false cutover gate before opening the database or calling Go.
The worker performs only an exact receipt lookup and local finalization; missing
receipts enter manual review, and it cannot credit or replay a provider payment.
`scripts/payment-recovery-scheduler.mjs --once` makes a bounded loopback-only
pass and exits nonzero on request failures or manual/conflict cases. It is an
entrypoint, not an installed timer or independent alerting system.

Configuration for a future isolated deployment, to be supplied by the owning
operator and never committed:

- Node version with `node:sqlite` (at least 22.13); verify the exact production
  Node/Next build and bundled migration files before use.
- `PAYMENT_RECOVERY_DB_PATH`: absolute path to the same existing, persistent
  SQLite file used by Prisma. Runtime compares it to Prisma's actual `main`
  database path; Vercel-style ephemeral runtime is rejected. Every replica
  must use the same durable filesystem with SQLite locking guarantees. A local
  copy on each replica does not provide global arbitration.
- `PAYMENT_EVIDENCE_KEY_ID`: stable active key identifier. Never reuse an ID for
  different key material. `PAYMENT_EVIDENCE_KEY_BASE64`: independently managed,
  securely generated 32-byte key encoded in canonical base64. Retain old keys
  securely for the evidence retention period and backups; the database stores
  only a verifier and encrypted evidence. Provision a reviewed evidence access,
  retention and key rotation procedure before enabling.
- `PAYMENT_RECOVERY_SERVICE_TOKEN`: a separately generated, protected bearer
  credential of at least 32 characters, used only by the recovery service and
  its scheduler. Protect the internal route at the network/service boundary and
  restrict configuration and process access to the service identity.
- `PAYMENT_RECOVERY_LOOPBACK_PORT`: local HTTP listener port for the scheduler.
  The scheduler cannot use a remote host or redirects; a site-managed timer and
  independent alerting on nonzero exit/manual cases are still required.
- Existing separately managed Go control service credentials and endpoint for
  the exact authenticated receipt lookup. No user session or submitted receipt
  is accepted as recovery authority.

Offline schema installation is explicit: after backups and writer quiescence,
`node scripts/payment-inbox-migration.mjs --apply ABSOLUTE_EXISTING_DB` installs
or upgrades the exact previous staged schema, and `--check` verifies it. Runtime
requests never run this migration. Do not apply it to production as part of this
work. Unknown triggers/indexes and altered definitions fail closed.

The global provider/ledger registry, verified historical import, external
credential/network/mount fencing of every older writer, split-database failure
protocol and independently monitored alert deadline remain unimplemented. This
SQLite inbox is not a global financial arbiter. The source live gate stays
false, and real Prisma-to-Go-to-PostgreSQL integration remains unverified.
