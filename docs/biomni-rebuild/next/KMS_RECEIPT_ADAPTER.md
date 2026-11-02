# KMS receipt adapter (`bga1k1`)

Status: adapter only. Not wired into the dispatch gate, no cloud call, no KMS
client. The legacy HMAC receipt path is unchanged.

## Protocol

```
bga1k1.<base64url(canonical payload JSON)>.<base64url(DER ECDSA signature)>
```

- Prefix is literal ASCII `bga1k1.`
- Payload field order is fixed and checked on verify:
  `schemaVersion, kid, alg, runId, revisionId, policyHash, model, configVersion,
   provider, region, locked, organizationId, credentialScope, issuedAt,
   validUntil, receiptId`
- Signed bytes: ASCII `bga1k1.` + the base64url payload segment, hashed SHA-256.
- Algorithm: `ES256` only (`EC_SIGN_P256_SHA256` in KMS terms). There is no
  fallback: a missing or different `alg` is refused.
- Signature is DER, base64url-encoded.

## KMS mapping

| Adapter | Google Cloud KMS |
|---|---|
| `kid` | full CryptoKeyVersion resource name, e.g. `projects/p/locations/global/keyRings/a1/cryptoKeys/receipt/cryptoKeyVersions/1` |
| `alg: "ES256"` / `EC_SIGN_P256_SHA256` | CryptoKey purpose `ASYMMETRIC_SIGN`, algorithm `EC_SIGN_P256_SHA256` |
| `signer(data)` | one `asymmetricSign` call on that version; callers wrap the SDK, this module never imports it |
| public key | `asymmetricPublicKey` → SPKI PEM registered in the key map |

## Key registry

```ts
type KmsPublicKey = { pem: string; status: "active" | "retired"; notBefore?: Date; notAfter?: Date };
type KmsKeyRegistry = ReadonlyMap<string, KmsPublicKey>;
```

Refusals: unknown `kid` → `a1_kms_receipt_key_unknown`; `retired` or before
`notBefore` → `a1_kms_receipt_key_inactive`; at/after `notAfter` →
`a1_kms_receipt_key_expired`. Rotation is a two-entry window: register the new
version before it starts signing, keep the old one until every receipt it signed
has expired, then drop it.

## Compatibility

- `signKmsReceipt(payload, kid, signer)` / `verifyKmsReceipt(receipt, binding, keys, now?)`
  are separate exports; nothing in `a1-model-registration.ts` or the worker gate
  reads them yet.
- A `bga1k1` receipt can never be verified by the HMAC helper and vice versa:
  the segment counts differ, so each entry point refuses the other format.
- Errors are stable codes only (`a1_kms_receipt_*`); no payload, key, token or
  binding value is echoed.

## Not done (needs real infrastructure)

- No KMS HTTP/SDK call, no `asymmetricSign`, no cost.
- No key-version discovery, no IAM/WIF wiring (templates live in the broker
  deploy PR), no rotation automation.
- No worker gate integration: that also needs the receipt table to store the
  `bga1k1` token and the key registry to be loaded from a trusted source.
## Offline hardening after independent review (2026-10-30)

The `bga1k1` verifier now checks the actual public key is EC P-256, not just
an `ES256` payload label. Dispatch binding also requires `model` and
`configVersion`. It refuses future issue times, invalid calendar timestamps,
non-increasing validity windows, invalid clocks, unknown key states and invalid
rotation dates. A receipt cannot predate the key's `notBefore`.

`kid` must name a numbered CryptoKeyVersion. Signing rejects extra payload
fields; verification requires exact canonical JSON and base64url. Token size is
bounded to 8,192 characters before parsing. Injected signer failures return only
a stable error code. New mandatory binding fields affect this additive adapter
only; the legacy HMAC path and Worker gate remain unchanged.

This module verifies signatures and binding, not receipt consumption or live
revocation. Integration must retain the database replay/lease gate and revocation
checks. The registry is trusted configuration; never construct it from a receipt
or an untrusted key endpoint. CryptoKeyVersion-to-public-key provenance still
requires controlled KMS discovery before real integration. `signer(data)` receives
raw domain-separated bytes: a future KMS transport must SHA-256 them exactly once
and send the digest to `asymmetricSign`, validate the returned key version and
integrity fields, and keep private keys inside KMS. No transport or cloud call is
claimed by these offline tests. Long-lived receipt policy must be bounded by the
issuer's approved lease policy; this adapter does not invent a deployment TTL.

## WIF/STS transport preparation

The explicit, offline-tested `createWifKmsSigner` helper now composes with this
adapter. See [runtime evidence, identity decision and remaining gates](WIF_STS_KMS_OFFLINE_PLAN_20261030.md).
It does not wire this adapter into the deployed Python broker or Worker gate.
