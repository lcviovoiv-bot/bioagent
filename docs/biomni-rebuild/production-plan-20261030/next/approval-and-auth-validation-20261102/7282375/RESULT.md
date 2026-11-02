# PR420 exact-source authentication and billing validation

This result supersedes only the earlier PENDING status of job7282375 in the parent README. Previous probe and failed jobs remain preserved. No new job was submitted.

After Slurm showed the originally requested cn6169 occupied with an estimated start on November9 and 33 same-partition same-architecture idle nodes, the coordinator authorized one update of the existing PENDING job's ReqNodeList to cn6162. Before/command/after records are attached. The remote update exit-code interpolation was not reliably captured; SSH exited0 and the after-state proves the requested-node change. No update retry was made. The immutable script still contains the original cn6169 directive; the recorded scheduler override is explicit, not hidden.

Job7282375 ran on cn6162 from 2026-11-02 12:23:56 to 12:25:53 +08:00 and completed in 1:57 with Slurm exit0:0. Requested resources remained 2 CPU/8G/20min/no-requeue. The ft_test partition uses exclusive allocation, so Slurm recorded an actual allocation of 64 CPUs; this is not represented as a two-core allocation. GOMAXPROCS2 and go -p1 remained in force.

Source: the exact 49 control blobs reconstructed for PR420 c663eb4b8d2eb05f051000fe9273439ba8857c8b, verified by the previously published manifest/verifier. This is not a Git checkout. Script SHA256 remained 3c59baabeb9d94d364b894017f172948000b169e646eb2f215c78ba566b1b758. Go1.26.10 linux/arm64 and private PostgreSQL17.11 were used.

Independent JSONL classification: auth6 pass, demopolicy6 pass, billing30 pass; total42 pass, zero failures, zero test skips, zero JSON parse errors. All three required package terminals passed. internal/db has no test files and is reported separately, not counted as a test pass. Go, tee and summary-parser exit codes are0; TEST_ACCEPTANCE and final result are PASS. Go dependency-download diagnostics were preserved separately from JSONL.

Cleanup: the exact job-owned PGDATA reports shut down, pg_ctl reports no server, postmaster.pid and socket are absent, temporary password file removed, PG_STOP_EXIT0 and PG_CLEANUP=confirmed. Downloaded logs match remote SHA256 records. No old PGDATA or production database was touched.

This closes the real isolated PostgreSQL test gap for these exact source packages. It does not certify production PostgreSQL16 parity, paired Next/Go deployment and rollback, live public SMS, real payment/refund providers, A1 execution isolation or a production GO. Other Windows CI workflows and end-to-end acceptance gates remain separate.
