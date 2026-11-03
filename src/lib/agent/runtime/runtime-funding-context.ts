import type { FundingFixtureOptions } from "./runtime-funding-origin";
import {
  readProductionFundingAuthority,
  selectUniqueProductionEpochId,
} from "./runtime-funding-authority";

/** Server-owned binding: test fixture resolver, or production pin-bound unique epoch. */
type Identity = Readonly<{ runId: string; userId: string; projectId: string }>;
type FixtureContext = { epochId: string; options: FundingFixtureOptions };
type FixtureResolver = (identity: Identity) => Promise<FixtureContext>;
/** Same-transaction query when caller already holds the SQLite write lock. */
export type FundingContextQuery = <T>(sql: string, ...values: (string | number | null)[]) => Promise<T[]>;
let fixtureResolver: FixtureResolver | undefined;
function fixtureGate(): boolean {
  return process.env.NODE_ENV === "test" && process.env.BIOGENIUS_TEST_MODE === "1" && process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE === "1";
}
/** Test harness only; no HTTP input can install or select this resolver. */
export function setFundingFixtureResolverForTests(resolver: FixtureResolver | undefined): void {
  if (!fixtureGate()) throw Error("funding_epoch_unverified");
  fixtureResolver = resolver;
}
export async function resolveFundingContext(identity: Identity, query?: FundingContextQuery): Promise<FixtureContext> {
  // Fixture path stays exclusive while the test gate is on (no fall-through to pins).
  if (fixtureGate()) {
    if (!fixtureResolver) throw Error("funding_epoch_unverified");
    const result = await fixtureResolver(Object.freeze({ ...identity }));
    if (!result || typeof result.epochId !== "string" || !result.epochId || typeof result.options?.testOnlyVerifier !== "function") {
      throw Error("funding_epoch_unverified");
    }
    return result;
  }
  const authority = readProductionFundingAuthority();
  if (!authority) throw Error("funding_epoch_unverified");
  const runQuery: FundingContextQuery =
    query ??
    (async <T>(sql: string, ...values: (string | number | null)[]) => {
      const { prisma } = await import("@/lib/db");
      return prisma.$queryRawUnsafe<T[]>(sql, ...values);
    });
  const rows = await runQuery<{
    epochId: string;
    protocol: string;
    authority: string;
    scopeJson: string;
    evidenceJson: string;
    evidenceDigest: string;
    state: string;
  }>("SELECT epochId, protocol, authority, scopeJson, evidenceJson, evidenceDigest, state FROM RuntimeFundingEpoch");
  const epochId = selectUniqueProductionEpochId(rows, { userId: identity.userId, projectId: identity.projectId }, authority);
  // Empty options: trustedEpoch uses hardwired production authority (no injectable verifier).
  return { epochId, options: {} };
}