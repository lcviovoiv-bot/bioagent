# Security Policy

## Reporting

Report suspected vulnerabilities privately to the repository owner. Do not open a public issue with credentials, tokens, private keys, or exploit details.

## Security-sensitive areas

Changes to these areas must complete the security checklist in the PR template before merge:

- `src/lib/agent/runtime/` — A1 receipts, binding, revocation, close/usage
- `services/biomni-worker/` — broker, ledger, RPC, sandbox
- `prisma/` — schema and migrations
- `deploy/broker/` — gateway, KMS/WIF, Secret Manager
- `.github/workflows/` — CI and release trust
- `SECURITY.md` and `CODEOWNERS`

## KMS / broker rules

- Private keys never leave KMS; no key export to env, logs, PRs, or chat.
- Receipts use a fixed algorithm; unknown `kid`, bad signature, or algorithm mismatch must fail closed.
- No automatic fallback from asymmetric KMS to HMAC.
- Legacy HMAC compatibility must be explicit and separately reviewed.
- `kid` identifies a specific CryptoKeyVersion; rotation must preserve a bounded verification window.
- Controller tokens come from Secret Manager or a read-only memory file; never CLI arguments, logs, or repository files.
- No real provider call or cloud spend without explicit budget authorization.

## Review process

1. Author opens a PR and completes the security checklist; every item that does not apply is marked as such.
2. No independent reviewer is required. The repository owner removed that gate on 2026-11-10.
3. Real KMS/broker production integration starts only after the repository owner gives written approval in the PR or a linked issue, and the endpoint/certificate/identity are provisioned.

## KMS adapter status

The KMS adapter (#370/#372) has tests. It must not be connected to real KMS until the repository owner records written approval as in step 3.
