# Execution ticket protocol candidate

This is an unregistered signing/verification module stacked on the execution grant store. Node is trusted control plane. It does not establish user approval, create grants, check live revocation or authorize direct process startup. Production private-key custody and rotation are not configured by this change.

Wire form is `BAEG1.<canonical-payload-base64url>.<signature-base64url>`. Signature is fixed P-256 ECDSA SHA256 over the first two components, 64-byte IEEE P1363 `r || s`. There is no client-selected algorithm, key URL or embedded verification key. `kid` selects only a trusted configured public-key map. Signing keys remain in the control plane; no environment or secret-file loader is included.

Payload binds version, stage/execute action, issuer/audience, kid/jti, run/revision/user/project and approvedContentDigest. Timestamps are safe-integer Unix milliseconds, with at most 60 seconds from issue to expiration and no clock-skew allowance. Expected action/identity/content bindings must be derived from trusted context and matched by the verifier. A stage ticket may not substitute for execute or vice versa.

Verification checks strict UTF-8, exact canonical JSON bytes and base64url, fixed fields and key curve/length, signature, lifetime and expected bindings. Duplicate JSON keys, BOM, alternate numeric/string encodings and extra fields cannot survive the canonical byte comparison. Payload size is bounded before decoding. Untrusted malformed input yields a generic error.

Online grant claim and stage revocation checks are REQUIRED after ticket verification. Do not consume by token or signature bytes: ECDSA can re-sign the same payload or have equivalent signatures. An alternate jti must not bypass an already claimed run/revision/content grant. Unknown claim results reconcile the same execution instead of starting twice. Expiry does not itself terminate a container; the independent watchdog and cleanup gates remain required.

All fixture keys are synthetic and generated in process. Only public keys and signed synthetic payloads are committed. TypeScript-to-Python and Python-to-TypeScript vectors test interoperability, not a deployed Python authorization endpoint. The Python script is deliberately a fixture verifier and must not be installed as a production verifier.

Independent static review found no blocker for this protocol slice. Local six tests cover identity/action mismatch, expiry, tampering, unknown keys, curve rejection, signed noncanonical bytes and reverse interoperability; TypeScript strict typecheck passed. The actual approved-record resolver, signing adapter, migration and stage/execute RPC integration remain separate acceptance work.
