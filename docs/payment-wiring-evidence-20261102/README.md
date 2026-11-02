# Frozen payment wiring evidence — not deployable

The source candidate is commit `dcf47312725049717f01233c1467f3bd14ad707d`, tree `c871f5af5823fe3ca83dbdc83bfb0fd1e938a4e9`, based on `d31ee50035045ade730af6c396f15a6c2adfd097`. `reviewed.patch` is that exact staged source delta, SHA-256 `5dac36e3895b13fa85905ebe345c7cd47602892e3a3ae205cc372382cdaa6978`; the enclosing evidence-only commit does not change those source files.

The independent review and raw 69-test log are retained verbatim. These are short isolated fixtures using temporary SQLite and simulated Next/Prisma/Go transport, not real Go/Prisma/PostgreSQL or provider validation. Live payment is explicitly blocked in code, and legacy wallet POST is retired: these are behavior changes and cannot be deployed without a reviewed compatibility window for existing recharge/pending orders, cross-history ledger reconciliation, global writer fencing, and a safe recovery/rollback plan.
