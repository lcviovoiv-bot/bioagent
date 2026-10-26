# Earlier combined-run failures (superseded)

The first aggregate run executed 1,019 test cases: 1,007 passed, 10 failed, and 2 skipped. This was superseded by the isolated 87-file run recorded in README.md (all files passed). The earlier failures were: three EBUSY cleanup errors in payment-reconcile, payments, and plan-lock-approve (fixed by disconnecting the shared Prisma client); three sqlite-additive shell cases using the system WSL launcher instead of Git Bash; and four verified-execution cases run with stale Prisma-engine paths in the combined process and before subsequent test fixes.
