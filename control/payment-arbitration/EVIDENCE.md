# Payment arbitration evidence — 2026-11-03

- Base PR #442 local commit `1f884428bb91a0e7bae3b6565350ffdf3639db0b`,
  tree `c7b2820982092676f5594cad8a2604882afedd13`; previous remote head
  `e0e29d1bd361d1b40fa01c28dc54c4e6182ac9f0`.
- `registry.sql` SHA-256 `61339e9af74b9f7247f132ff3f7d027ff7d83e7771dec5844957d61c4ed722ee`;
  #411 Go overlay SHA-256 `ee2629c52c3578361d24a59d6c539e06b35c9e5ca9a3195dd49bb81ccad5b0f1`.
- Synthetic PostgreSQL 16.15 fixture: `run-supervised-postgres-test.ps1` passed,
  including different-key provider collision, same-key replay, transaction
  rollback, source conflict, v2 receipt backfill, definer temp-table shadow,
  null/USD preservation, reviewer resolution, importer/barrier and
  resolver/barrier races, and selected named-role privilege failures. Logs:
  `D:/codex-payment-global-pg-test-20261103.log`, SHA-256
  `2eb5d946f224e05589c9d7d9a1e735cfc5b1579a1c8672b488fc5ed4ef92467a`.
  The logged `division by zero` lines are intentional failure-path checks of
  `fence-audit.sql`, not unexpected test errors. The fixture uses synthetic
  tables approximating #411, not a running Go service or real customer data.
- The isolated container used `--network none`, non-root UID, capabilities
  dropped, seccomp, no-new-privileges, read-only root, bounded tmpfs, PID,
  memory and CPU limits, and no host mounts/ports. Its stopped state was
  `exited false 0` and the supervisor confirmed it absent. The trusted
  boundary is Docker Desktop VM/rootful daemon, not a rootless runtime.
- #411 overlay applied cleanly to an isolated source copy. With Go 1.27.3,
  private module/build caches, GOPROXY=off and GODEBUG=goindex=0,
  `TestPaymentRegistrySQLStateMapping` and
  `TestPaymentV2RequiresServiceAndSession` passed. Raw log
  `D:/codex-payment-global-go-test-20261103.log` SHA-256
  `550cf938664e468ca822ec0701ac1a3bdc66b5a0d5bb31b1bbb30576dc1cab07`.
  No Go-to-PostgreSQL call was made by these two tests. The isolated 52-file
  source tree, hashed as sorted relative path + NUL + per-file SHA-256, was
  `ea922806bd639b94de4922aa1c86b26513bdf8c74f53724388ff41d6cc0626e8`.
- In a separate private checkout at base tree c7b282..., `next typegen .`
  passed after offline dependency installation. Private Prisma Client 5.22
  generation used the pinned official engine commit
  `605197351a3c8bdd595af2d2a9bc3025bca48ea2` and HTTPS checksum validation.
  TypeScript initially exposed a real readiness transaction-interface type
  mismatch. After copying the two exact fixes into that private checkout,
  `tsc --noEmit` passed. SHA-256 of `payment-readiness.ts` is
  `0d8e66e16e5f6bcf824006fb736dab71c8f0c9d47fd51fa9bbcb9fc1d727b8d6`;
  `control-order-readiness.ts` is
  `0d6f643a83520c25cafb005c01e1d928f3c9e3ace4c78594b4390cf7fc86f11c`.
  Next production build was not run.
- Independent security review identified and verified fixes for temporary-schema
  shadowing, historical conflict persistence, v2 import, receipt lookup/replay,
  role SET/ADMIN, schema ownership, server-file and parameter privileges. A
  separate reviewer verified the local-container boundary and supervisor
  design. Neither review proves externally revoked credentials, complete
  historical evidence, production deployment, or real Prisma/Go/PostgreSQL
  cross-store integration.
