# KMS offline implementation and independent review — 2026-10-30

Production remains unchanged; A1 remains default-off. This is not real KMS,
provider usage, deployed isolation or production acceptance.

## Scope and ownership

Base: `6343486b0a7f3b5a547686207799cf3b07a378ac` (includes #370 adapter and #371
review policy). Existing implementation was reused. Root agent owns the patch;
independent `change-reviewer` agent `/root/kms_security_review` performed the
security review, and `test-runner` agent `/root/kms_validation` ran validation.
These are independent automated reviews, not a human GitHub CODEOWNER approval.
Named operational/code-owner review and branch protection remain deployment gates.

## Findings resolved

- ES256 label accepted RSA/P-384 keys: now enforce actual EC P-256 public keys.
- model/configVersion omitted from dispatch binding: now both mandatory.
- future/invalid/reversed timestamps and invalid clocks bypassed constraints:
  strict UTC/calendar, increasing window and issue-time checks added.
- unknown key state and invalid rotation dates: fail closed; receipt cannot
  predate key activation; retired keys still need bounded expiry.
- non-version kid, extra/duplicate/noncanonical payload and unbounded token:
  concrete version resource, canonical encoding and 8 KiB input cap enforced.
- injected signer errors leaked upstream text: stable redacted failure code.

No HMAC downgrade, no Worker wiring, no cloud SDK dependency or credential change.

## Exact reviewed source content

SHA-256 of reviewed working-tree bytes:
- `src/lib/agent/runtime/a1-kms-receipt.ts`:
  `7bf2e4f264a79d4fa976c2e61b833c58703146420a7e9c52ba901bf654d61b02`
- `tests/a1-kms-receipt.test.ts`:
  `3a828127772232517768a388cce2dd8830b0b16d2317099d96e2c92040fad401`

Review conclusion: no remaining actionable finding in these two files at these
hashes. Reviewer reproduced the original faults, then confirmed they were rejected
by the patched implementation; 30 additional adversarial assertions passed.
The assertions were reviewer-run in memory; committed regression coverage is in
the test file, not a claim that a separate 30-case suite is checked in.

## Independent validation

Environment: Node v24.19.0, tsx v4.23.13. Existing local dependencies were read
without installing or mutating them. In isolated worktree based on the above SHA:

```text
node <existing-dependencies>/tsx/dist/cli.mjs --test tests/a1-kms-receipt.test.ts
# exit 0; 16 pass, 0 fail/skip
node <existing-dependencies>/tsx/dist/cli.mjs --test tests/a1-registration-revocation.test.ts
# exit 0; 8 pass, 0 fail/skip
node <existing-dependencies>/typescript/bin/tsc --noEmit --typeRoots <existing-dependencies>/@types --types node --moduleResolution bundler --module esnext --target es2022 --skipLibCheck src/lib/agent/runtime/a1-kms-receipt.ts tests/a1-kms-receipt.test.ts
# exit 0; scoped type check only
```

No full-repository type-check, exact-head CI or live KMS success is claimed.

## Next acceptance tasks

- T05/T07/T15/T26: retain not_adjudicated until real issuance, trusted registry,
  Worker gate, replay-store consumption, revocation and terminal usage/close prove
  the complete chain. This offline result closes only the adapter repair/review
  subtask, not the entire tasks.
- Real transport must verify digest semantics, response integrity and returned
  CryptoKeyVersion; trusted registry must pin public-key provenance and refresh
  under controlled rotation. OIDC issuer/audience/subject and Secret Manager access
  must be independently provisioned and checked. No real credential is requested
  in chat or stored here.
- Preserve default-off production behavior. Human code-owner review and required
  CI precede merge; production switch requires separate explicit approval.
- T17: see [Round49 trace](AIRWAY_823_SOURCE_TRACE_20261030.md). PLAN/results found;
  raw input/RDS/filter/environment remain missing, so 823 remains unreproduced.
