# Funding integration draft — not production GO

Stacked on PR436, immutable parent 5948c96f2a7d27b344cbf848aad22cba8b7c5c44.
This integrates immutable funding origin and guarded freeze, noFunds/quota-only
cancellation, terminal observation, Node HMAC registration v3, and reviewed P2
fixes for cancellation-event binding and reauthorization at consumption.

Independent local validation covers 123 DISTINCT tests across the base snapshot
plus one explicit wallet-test overlay. The base run was 122/123 (one failed wallet
expectation); only that 19-test suite was rerun, passing 19/19. These counts are
NOT additive: do not claim 142 tests or a clean initial run. Base and overlay tsc
both exited 0. Original failing logs and both manifests remain packaged.
Base manifest SHA256: f964e39c975b8d6b3799862eb8c39e7c047186b8914e92528a4b3d6e73ce6451
Single-test overlay SHA256: 46ee9d58bff5ef24a16c6e398d558879c5410291f03f54fb8335fdeca66d9ab5
All executable changes match the independently tested snapshot (base + overlay).
The documentation-only docs/a1-registration-v3.md was not copied into that test
snapshot: its separate reviewed SHA256 is
0abef873e498c7bd1c965ca293cdf4139aec3bc463d75b568d96faa269be1950.
This is local frozen-snapshot evidence, NOT exact-head GitHub CI.

Production epoch validation and the server authority resolver still hard-reject.
Real deployment/Windows378 isolation, old control drain and trusted legacy
recovery, real provider execution/usage, monitoring, rollback and production
acceptance remain incomplete. Registration v3 is a cryptographic prerequisite,
not a completed issuer/guardian integration. Do not merge/deploy/enable A1.
Canonical schema migrations and trigger verification require separate approval;
no production database migration, real money operation or provider call was run.
Evidence packaging is an explicit log/manifest allowlist: no DB or credentials.
