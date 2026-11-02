# Execution grant SQLite schema

Apply `prisma/sql/20261102_a1_execution_grant.sql` explicitly to a new, empty grant table before enabling the store. The store validates the table definition including its CHECK constraints on every operation and fails closed with `grant_schema_not_ready` if it is missing, old, or differs. It does not migrate legacy grants or invent dispatch bindings for existing rows; handle such installations separately after investigating existing executions. Unknown executions remain pending and must not release funds on the basis of this store alone.

`leaseUntil` is declared BIGINT to match Prisma's `BigInt`. The owned SQLite test runs Prisma 5.22 `db push --skip-generate` against the matching model and an existing row, and checks that both the row and the exact table definition remain. This only proves the matching no-op push: any future schema change that causes SQLite table reconstruction can remove CHECK constraints. Verify the explicit SQL and readiness after maintenance; do not rely on Prisma to preserve unsupported CHECK constraints. In an isolated experiment, declaring the column INTEGER caused Prisma to rebuild the table and remove both CHECK constraints; BIGINT avoided that mismatch.

Holder status is observational and cannot authorize a start. HTTP integration must authenticate the requesting instance and bind that identity to the holder before calling the store. Terminal cleanup, reconciliation and fund release are outside this component.

The SQL uses `CREATE TABLE IF NOT EXISTS`: on an old table it can succeed without changing anything. A successful SQL command alone is not a successful migration; the readiness check must pass before enabling the store.
