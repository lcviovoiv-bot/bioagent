# KMS Receipt Security Review Process

Applies to `bga1k1` and any real KMS/broker integration.

## Current status

- Adapter merged in #370: `5826dbc1`
- Tests: 9/9 KMS, 14/14 registration/revocation, `tsc --noEmit` exit 0
- **No named independent security reviewer**
- Offline independent automated review and repair evidence: [2026-10-30 receipt](KMS_OFFLINE_REVIEW_20261030.md). This is not human CODEOWNER approval or production authorization.
- Adapter is not wired into the worker gate and must not be connected to real KMS until this review is complete

## Reviewer assignment

- Reviewer must be independent of the adapter author.
- Record name/handle, date, commit SHA, and findings in the PR.
- `CODEOWNERS` must point at the reviewer/security team before production.
- Branch protection must require code-owner review for security-sensitive paths.

## Checklist

### Protocol

- [ ] Domain separation is unambiguous (`bga1k1.` prefix)
- [ ] Payload field order is fixed and canonical
- [ ] Unknown/extra fields are rejected
- [ ] `schemaVersion`, `alg`, `kid` are covered by the signature
- [ ] Timestamps use a fixed UTC format and are validated

### Signature

- [ ] Algorithm is fixed to ES256 / `EC_SIGN_P256_SHA256`
- [ ] Signature encoding is DER, base64url, bounded size
- [ ] Verification uses the KMS public key for the exact `kid`
- [ ] Malformed DER fails closed
- [ ] No fallback to HMAC or any other algorithm
- [ ] No key material in errors/logs

### `kid` / rotation

- [ ] `kid` is a full CryptoKeyVersion resource name
- [ ] Unknown `kid` rejects
- [ ] `active` key verifies
- [ ] `retired` key verifies only before `notAfter`
- [ ] `retired` key without `notAfter` rejects
- [ ] Rotation overlap is bounded and tested

### Binding / replay

- [ ] run/revision/policyHash/provider/region/locked/org/credentialScope are checked
- [ ] Expiry is enforced from the signed payload
- [ ] Replay is handled by the receipt store, not only by signature
- [ ] Cross-organization and binding mismatch tests exist

### Operations

- [ ] Private key never leaves KMS
- [ ] Controller token from Secret Manager / read-only memory file
- [ ] No cloud SDK call in tests; signer is injected
- [ ] Real KMS integration has budget authorization
- [ ] Rollback/default-off path documented

## Required evidence

- Commit SHA
- Test commands and exit codes
- Reviewer findings and disposition
- Any residual risk accepted in writing
- Explicit statement that no real KMS call occurred during adapter tests

## Gate

Real KMS integration may start only after:

1. named independent reviewer assigned;
2. review recorded on the PR;
3. findings resolved or accepted;
4. KMS/WIF/Secret Manager provisioned;
5. controller token injected through the controlled channel.
