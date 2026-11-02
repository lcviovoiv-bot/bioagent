# Security Policy

## Reporting

Report suspected vulnerabilities privately to the repository owner. Do not open a public issue with credentials, tokens, private keys, or exploit details.

## Security-sensitive areas

Changes to these areas require an independent security review before merge:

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

1. Author opens a PR using the security checklist.
2. A named independent security reviewer is requested via `CODEOWNERS` or the PR reviewer field.
3. The reviewer records findings and either approves or requests changes.
4. Security-sensitive PRs are not merged on the author's self-approval.
5. Real KMS/broker integration starts only after the review is recorded and the endpoint/certificate/identity are provisioned.

## Current gap

Named reviewer: **刘畅** (GitHub handle pending). `CODEOWNERS` still points at the maintainer as a temporary fallback because the handle is unknown.

The KMS adapter (#370/#372) has tests but **no recorded independent human security approval**. It must not be connected to real KMS until the named reviewer records findings and the handle is added to `CODEOWNERS`.
