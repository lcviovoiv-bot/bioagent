# WIF → STS → KMS: runtime finding and offline implementation

Date: 2026-10-30 (Asia/Shanghai). Base `f9764eb6`. Production unchanged, A1
remains default-off. Raw non-secret observations are retained in
[WIF_RUNTIME_EVIDENCE_20261030.json](WIF_RUNTIME_EVIDENCE_20261030.json).

## Decision update (2026-10-30)

Product owner 刘畅 decided the broker itself is the OIDC issuer for the
provider that is already configured with `issuerUri`
`https://broker-preprod.bioagent.cloud`. The external-IdP preference in the
sections below is superseded for that provider. The security constraints are
not: no public mint, no caller-selected `sub`, no use of the receipt KMS key
to mint identity, no IAM binding in the issuer change, and A1 stays
default-off. Operator steps and the threat model are in
[BROKER_OIDC_ISSUER_20261030.md](BROKER_OIDC_ISSUER_20261030.md). The JSON
evidence file remains the record of the earlier inspection, including the 404s
observed before this issuer existed.

## Actual environment and selected route

Read-only SSH confirmed Tencent CVM, Ubuntu 24.04.4, Python 3.12 and a running
`biogenius-broker` systemd service under its dedicated user. Port 18791 and gateway
8443 are loopback-only; public TLS is on 443. `NoNewPrivileges`, strict system
protection and home protection are enabled. healthz returns 200; the configured
issuer discovery document and tested JWKS path return 404. Gateway health is not
upstream authentication, key access or five-endpoint completion evidence.

The application directory is at `6d29754f42c7b006c6556f412e7ac9221e6344ef`, not
main `f9764eb6`. Disk SHA/hash does not establish which source the running Python
process loaded. No service was restarted or deployed during inspection.

Choose **external trusted OIDC federation with controlled short-lived token
injection** for this non-GCP runtime. A GCP attached service account is not
available merely because the target KMS lives in GCP. No functioning issuer was
found in the bounded inspection; this is a viable integration design, not a
claim that a usable live identity has been provisioned.

An infrastructure owner must identify the real issuer and its workload-attestation
policy. Bind a dedicated preproduction subject to the broker service; do not let
an arbitrary caller choose `sub`. Deliver tokens through a protected runtime
source (for example a service-owned memory file refreshed atomically by the
identity agent), never environment values, CLI, logs or repository files. The
new code deliberately injects the source callback; it does not invent a file
path, sign an identity JWT or create an issuer. File permission/rotation checks
belong to the future concrete source implementation and remain a gate.

The existing provider's issuer must be reconciled to the actual issuer with
reviewed IAM changes. An uploaded JWKS can remove the public-discovery dependency,
but still needs a genuine signing/attestation service and controlled key rotation.
Do not turn the business domain into a pseudo identity provider; do not use the
receipt KMS key to bootstrap credentials required to reach that same KMS. CI's
GitHub OIDC identity is not the long-running broker daemon identity.

## Offline implementation

`src/lib/agent/runtime/a1-gcp-kms-signer.ts` provides `createWifKmsSigner` for the
existing `KmsSigner` interface. Both subject-token source and HTTP transport must
be supplied explicitly. No ADC lookup, metadata call, SDK, credential file read,
network default, Worker import or production configuration change is introduced.

- Exact issuer, OIDC audience and subject plus short token lifetime are preflighted.
  This decodes claims only; **Google STS authenticates the JWT**. Local preflight
  never authorizes signing by itself.
- OIDC audience and STS audience are distinct fields. STS target is fixed to
  `https://sts.googleapis.com/v1/token`; no bearer header is sent to STS.
- The service uses direct federated resource access with only the KMS scope. IAM
  still must grant the approved principal signing access to the selected key.
  Service-account impersonation is not implemented or assumed.
- Overall monotonic deadline covers token source, STS and KMS, including ignored
  AbortSignal and delayed timer callbacks. No automatic retry/cache is used.
- Explicit `createGoogleRestTransport(fetcher)` permits only fixed Google routes,
  disables redirects/cookies, limits streamed response bytes to 32 KiB, and never
  includes upstream errors in returned signer errors. Custom injected transports
  are trusted dependencies and must obey equivalent restrictions without logging.
- KMS signs SHA-256 exactly once, with request digest CRC32C. Returned version,
  verifiedDigestCrc32c, signature CRC32C and canonical encoding are checked; the
  actual signature must verify using the trusted, pinned P-256 public key.
- Configuration and input bytes are snapshotted before asynchronous work. Private
  keys remain outside the adapter. Known key-version metadata/public-key provenance
  and disabling/rotation policy must come from controlled configuration.

This new TypeScript helper is not imported by the deployed Python broker. A
reviewed Python-to-signing-service bridge or equivalent Python integration, issue
route, trusted key registry, replay consumption, revocation and close/usage remain
separate tasks. Offline fixture composition with `signKmsReceipt` is not deployed
integration evidence.

## Concrete next tasks and acceptance

1. **Identity owner / T05,T07:** identify issuer/attestation, exact `iss/aud/sub`,
   configure provider subject mapping and restrictive condition plus least-privilege
   KMS IAM. Verify STS grants only the intended subject and rejects wrong subject,
   audience, expiry and signature. Save redacted responses, not token values.
2. **Runtime owner / T07,T15:** implement protected token-source injection with
   service ownership, restrictive permissions, atomic refresh, expiry and no secret
   logging. Verify invalid ownership/symlink/expired input is rejected. No long-lived
   service-account key fallback.
3. **KMS owner / T05,T26:** specify region/version, provision signing key and trusted
   public-key registry, run authorized real STS→KMS call, verify digest/integrity and
   pinned version, rotation and disablement. No cloud cost without budget approval.
4. **Broker owner / T15,T26:** connect the signer to the actual Python broker via a
   reviewed interface. Validate issuance→consumption→revocation/termination→close
   and usage idempotency; confirm the deployed revision and process restart receipt.
5. **Main / T28,T29:** named human CODEOWNER review and exact-head CI, then isolated
   deployment/integration evidence; maintain NO-GO until full release conditions.

All original 41 task and 1,686 work-item implementation statuses remain
`not_adjudicated`. This report closes offline adapter preparation only.

## Source references

- Google WIF: https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-other-providers
- STS contract: https://docs.cloud.google.com/iam/docs/reference/sts/rest/v1/TopLevel/token
- KMS signature/integrity contract: https://docs.cloud.google.com/kms/docs/reference/rest/v1/projects.locations.keyRings.cryptoKeys.cryptoKeyVersions/asymmetricSign

These specifications informed the implementation. They are not evidence of our
cloud resource state; project/provider existence remains based on the separately
recorded provisioning report until an authorized cloud read verifies it.

## Independent verification and review receipt

Base: `f9764eb6bf090e2d01607d3f0b7ef37e3e5aa460`. Implementer: root agent.
Reviewer: independent `change-reviewer` agent `/root/wif_kms_security`.
Validator: independent `test-runner` agent `/root/kms_validation`.
Automated independent review is not human CODEOWNER approval.

- New transport suite 13/13, existing receipt 16/16, revocation compatibility 8/8:
  37 pass, 0 fail/skip, exit 0.
- Strict scoped TypeScript check passed, exit 0 (not full repository tsc).
- Reviewer reproduced a timer-delayed deadline bypass in the initial patch;
  monotonic deadline and final check fixed it. Independent blocking-source/STS/KMS
  probes now all refuse; wrong pinned key is refused; chunked fetch fixture works.
- Final review: no remaining actionable finding within this offline scope.
- Environment: Node v24.19.0, tsx v4.23.13, TypeScript 5.9.3.
- Source SHA-256: `38222ef34709d328df03d5609a2726116f4d54bd3ab3eca6d4796c375cac33a1`.
- Test SHA-256: `ac0292e287cbfc5ee592a530d05f213ad334b7f656a208de6290a1b68bf30f39`.

Commands used existing local dependencies read-only:

```text
node <node_modules>/tsx/dist/cli.mjs --test tests/a1-gcp-kms-signer.test.ts
node <node_modules>/tsx/dist/cli.mjs --test tests/a1-kms-receipt.test.ts
node <node_modules>/tsx/dist/cli.mjs --test tests/a1-registration-revocation.test.ts
node <node_modules>/typescript/bin/tsc --strict --noEmit --typeRoots <node_modules>/@types --types node --moduleResolution bundler --module esnext --target es2022 --skipLibCheck tests/a1-gcp-kms-signer.test.ts tests/a1-kms-receipt.test.ts tests/a1-registration-revocation.test.ts
```

The node integration workflow includes both new transport and existing receipt
suites. No runner/billing policy, permissions or deployment trigger was changed;
local success does not establish that a remote job was scheduled or passed.
