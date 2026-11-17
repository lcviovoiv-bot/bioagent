import assert from "node:assert/strict";

/**
 * The plan layer is retired (S4 of 4).
 *
 * Suites used to prove "this path writes no AnalysisPlan row" by counting rows
 * before and after. There is no table to count any more, so the same intent is
 * asserted structurally: the Prisma client exposes no `analysisPlan` model and
 * the schema carries no `AnalysisPlan` table. A run that quietly resurrected
 * either one would fail here instead of silently passing on a zero count.
 */
export type PlanTableProbe = {
  $queryRawUnsafe: (sql: string, ...values: unknown[]) => Promise<unknown>;
  analysisPlan?: unknown;
};

export async function assertNoPlanLayer(db: PlanTableProbe, message = "the plan layer is retired"): Promise<void> {
  assert.equal(db.analysisPlan, undefined, `${message}: Prisma exposes no analysisPlan model`);
  const rows = await db.$queryRawUnsafe(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='AnalysisPlan'",
  ) as unknown[];
  assert.equal(Array.isArray(rows) ? rows.length : 0, 0, `${message}: the AnalysisPlan table is dropped`);
}
