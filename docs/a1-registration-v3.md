# Node HMAC registration receipt v3 (candidate, not wired)

This is a separate protocol from Python usage receipts and KMS receipts. Legacy
`signRegistrationReceipt` / `verifyRegistrationReceipt` remain V1/V2 audit APIs.
New consumers must explicitly use `verifyGuardianRegistrationReceiptV3`.

The canonical signed body is UTF-8 JSON, fixed key order:
schemaVersion, runId, revisionId, policyHash, model, configVersion, issuedAt,
validUntil, receiptId, keyId, provider, region, locked, organizationId,
credentialScope, inputHash, approvedContentDigest.
The envelope is unpadded canonical base64url(body), dot, unpadded
base64url(HMAC-SHA256(secret, encodedBody)). Unknown/duplicate keys, reordered or
whitespace JSON, alternate encodings, invalid timestamps and old schemas refuse.
Both SHA256 fields are independently mandatory and compared to expected fields.
`inputHash` is the manifest inputHash; `approvedContentDigest` is
SHA256(`bioagent-approved-content-v1\n` + canonical manifest JSON). Neither is a
request-body digest, receipt digest, or an alias for the other. Amount changes
change the approved budget digest or model policy hash, hence content binding.

`loadPersistedRegistrationContentBinding` reads an actual grant and model approval
in one database transaction. It revalidates canonical manifest bytes, digest,
identity and verified policy binding and returns a SNAPSHOT PARTIAL plus frozen
policyValidUntil. It does not assert current execution authority or invent routes.
There is no persisted frozen provider/region/organization/credential scope source
in this slice. A future reviewed caller must supply those from independent frozen
authority, compare complete V3 binding, constrain receipt.validUntil to
policyValidUntil, check revocation, current grant/run status, dispatch/claim,
close/funding fences, and key rotation. Unknown/retired key IDs cannot fall back
when a key map exists. Unverified keyId is only a key-selection hint.

No production issuer/broker/worker/guardian call site is added. Defaults remain
closed. This prerequisite verifier is not a full authorization/dispatch operation.
No migration, package installation, generation, Python edit or paid call is needed.
Shared manifest vector `tests/approved-content-vector.json` is used unchanged by
the V3 tests and existing Python cross-language checker.
