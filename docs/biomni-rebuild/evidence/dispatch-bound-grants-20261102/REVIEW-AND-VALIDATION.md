# Dispatch-bound grants and ticket V2 candidate

Base: PR430 f1f79fb0075250bdbc310aa08d421670a56dfeba, reconstructed isolated candidate. No production files, databases, keys or deployment changed.

The grant stores a random dispatch ID and a hash of the current Node lease. BAEG2 signs that dispatch ID; BAEG1 is rejected without fallback. Raw Node lease tokens are not sent to Python. An issued, unclaimed grant may be rebound under a database writer lock; claimed/unknown grants cannot restart after lease turnover. Authenticated holders retain a stop/status path after approval deletion or authority loss. Loss is committed as unknown and cannot revive when authority returns.

Independent change-reviewer found two P1 defects in the first draft: status-only authority loss could revive, and missing run/revision prevented the holder stop response. Both were fixed; the reviewer rechecked store SHA256 994f5de331fe2b5a9c6b98d3033c73d33dafcdfca4c5a5c10b6541c5dcfc8901 and tests 5ab4b99e59586c8979e83aed9e77ea168e3efed18b94593c01365511e59f78507. The P2 transaction lock-order issue was also fixed: writer UPDATE precedes readiness reads. The second review found no remaining publication blocker for these components; it did not certify production integration.

Validation: actual owned SQLite and Prisma store suite 15/15, ticket suite 7/7, scoped combined suite 43/43; zero skips. Python/Node synthetic public-key vectors verify both directions. Full TypeScript no-emit check exited0. The exact workflow authorization test command initially failed because resolver fixtures used removed issue(b); only their calls were updated to issueForDispatch(b,"dispatch"), matching their already seeded live lease. Assertions remain intact. The repeated workflow command passed48/48 with zero skips. The original failure log is preserved. These are overlapping suites, not additive unique-test counts. Remote exact-head CI is still required.

The explicit SQLite DDL and Prisma model now agree. CREATE IF NOT EXISTS alone does not upgrade a legacy table: strict readiness rejects missing/old/constraint-stripped schemas. An owned-database Prisma db-push no-op preserved the row and CHECK constraints; this is not evidence for arbitrary schema rebuilds or production migration.

Outstanding production gates: authenticated HTTP service/instance binding, actual broker journal and RPC wiring, independent stop fence, trusted cleanup/finish, atomic cancellation and billing veto across revisions, key custody, real Windows378 execution and rollback. No GO or A1 activation is implied.
