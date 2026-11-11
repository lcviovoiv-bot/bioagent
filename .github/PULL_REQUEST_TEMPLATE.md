## Summary

<!-- What changed and why. -->

## Verification

- [ ] Tests added/updated and passing
- [ ] `tsc --noEmit` / relevant typecheck
- [ ] Migration is additive and reversible (if applicable)
- [ ] Feature is default-off (if production behavior changes)
- [ ] Rollback path described

## Security review

Required for `src/lib/agent/runtime/`, `services/biomni-worker/`, `prisma/`, `deploy/broker/`, `.github/workflows/`, `SECURITY.md`, `CODEOWNERS`.

- [ ] No secret, token, private key, or credential is committed, logged, or passed on the command line
- [ ] KMS signing uses a fixed algorithm; unknown `kid` and bad signatures fail closed
- [ ] No automatic fallback from asymmetric KMS to HMAC
- [ ] `kid` is bound to a specific CryptoKeyVersion and rotation window is bounded
- [ ] Controller token comes from Secret Manager / read-only memory file
- [ ] Tests cover expiry, replay, binding mismatch, wrong key, and malformed input
- [ ] Real KMS/broker production integration: owner's written approval linked (or not applicable)

## Evidence

<!-- Run IDs, SHAs, log links, hashes. Queued/cancelled/local-only does not count as remote success. -->

## Not claimed

<!-- Explicitly list what this PR does NOT prove. -->
