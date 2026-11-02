# Approval execution policy integration

Base: PR427 8c67ac91f3b55e665c7c930540719f899899db03, stacked through PR426/424 on main dcb3d65949c0f382ced0c4782e251076d39a4155.

The real authenticated approval route now freezes the operator execution policy after model policy in the same Prisma transaction. The snapshot retains the original reviewed plan/budget UTF-8 text and hashes, pinned image digest, model binding, resource and output policies. Missing/invalid policy aborts before funding; the transaction rolls back run, revision, model record and approval evidence. No production PlatformConfig row or image was created.

Verification: 41/41 combined local tests, no skips, including native SQLite grant tests, separate actual Prisma adapter tests and 6 real runtime route tests. Complete repository TypeScript check exited 0. These are synthetic local fixtures, not actual provider/worker execution. Prior publication source/test/workflow blobs were checked before overlaying this slice. Initial isolated snapshot omitted baseline data/config assets; their exact dcb blobs were restored before final verification. No dependency regeneration or production DB access was used.

Independent security review found no draft blocker in the exact snapshot helper and actual approval transaction. Follow-up coverage: route-level preflight-to-transaction raw revision drift and combined freeze/resolver DB integration. Helper tests already cover raw revision drift and snapshot reconstruction, while route tests cover real transactional rollback and funding exclusion.

Production gates remain: verified payload image and allowlist, worker recognition/enforcement of this candidate policy, online stage/claim/renew/revocation, independent supervision, actual cleanup/usage and real approved tasks. Never configure the candidate policy and treat an older worker as enforcing it. Existing A1 defaults and production are unchanged by this draft.
