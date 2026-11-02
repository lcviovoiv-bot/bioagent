# Draft only: close intent and execution provenance
 
 This is an integration draft based on PR430 head 81d602b996581c6233cdedf6109eb4055eebcf53, not a release candidate. Do not merge or deploy it yet. Production and A1 activation are unchanged.
 
 The candidate adds permanent financial close fences, creation-time irreversible execution provenance, guarded first claims and worker recovery, same-transaction local wallet settlement, approval/funding/reservation fences, and causal never-claimed queued cancellation proofs. Review found and corrected cross-owner first freeze, ambiguous control-to-local funding, cancelled first funding/reservation, and pending cancellation retry bugs.
 
 Never-started cancellation is HARD DISABLED in production before any database access. Only explicit isolated test fixtures may exercise it. Existing local metadata and ledgers do not prove absence of legacy remote in-flight funding. Immutable funding origin plus independently verified deployment isolation must replace this gate before production activation.
 
 Independent v2 frozen-snapshot validation: eight suites, 71 pass / 0 fail / 0 skip, full TypeScript exit 0. V3 adds reviewed pending-cancellation retry changes and updated documentation; its pending cancellation suite passes 15 / 15. Do not add overlapping counts or describe this as real provider execution, real money, or exact-head GitHub CI. V3 original runtime regression currently fails on missing canonical provenance schema in its legacy fixture (and teardown EBUSY); the earlier runtime close-evidence failures remain unresolved, not disproved. Original organization regression remains 10 pass / 1 fail: orphan legacy reservation close_job_missing. Raw failures are preserved.
 
 Outstanding: canonical full runtime fixture and functional regressions; immutable funding origin / activation epoch and old control drain proof; quota-only compensation; trusted orphan legacy recovery; started-task cleanup/amount producer; payload-bound control settlement; guardian authority and actual Windows378 isolation; real provider usage, monitoring, rollback and production acceptance.
 
 SQL and Prisma model changes require explicit canonical migrations and trigger verification, not db push alone. No production migration was performed. This draft must not replace the passing PR430 branch or be reported as production GO.
 