# Dispatch-bound execution tickets

The candidate wire prefix is `BAEG2` and payload `version` is `2`. Every stage/execute ticket includes a required `dispatchId`, placed after `jti` in the fixed canonical payload. The verifier requires an independently supplied expected dispatch ID. V1 tokens and absent or mismatched dispatch claims are rejected without fallback.

`dispatchId` must come from the persisted grant issued under the exact live Node dispatch lease. It is not a caller-provided manifest, identity credential or Node lease token. A valid signature alone never permits execution: the actual broker must authenticate independently and claim this persisted dispatch online. A stale token must not be paired with the Node run's newer lease. No raw Node lease token is sent to Python.

Stage does not consume the execution claim. Execute requires the matching live grant and may start only on a first `start` decision; replay or a lost claim response reconciles the original execution and cannot spawn. Terminal, unknown and previously claimed grants cannot be reissued as fresh start permission.

P256/SHA256/P1363, fixed local key lookup, canonical UTF-8 JSON/base64url and the maximum 60-second ticket lifetime are unchanged. Service identity and expiry-independent holder status/cleanup endpoints are separate from this ticket. `jti` is not treated as the durable launch identity; dispatch plus grant/holder state is authoritative.

Seven ticket tests cover dispatch substitution, missing dispatch fields, legacy rejection, malformed/signed noncanonical payloads, key/action/identity binding and lifetime boundaries. Synthetic TypeScript-signed/Python-verified and Python-signed/TypeScript-verified vectors preserve only public keys. These fixtures are not a production Python authorization adapter, key provisioning or live broker acceptance.

Activation still requires atomic cancellation/billing vetoes, authenticated online routes, durable broker holder journal, independently enforced fencing and trustworthy cleanup evidence. This protocol change does not enable production A1.
