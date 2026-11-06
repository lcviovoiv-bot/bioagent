/**
 * Who owns the wallet balance.
 *
 * There used to be two production ledgers: Go (biogeniusd) when
 * `BIOGENIUS_CONTROL_PROXY=1`, and Prisma otherwise. That switch is gone from
 * the wallet path. A production process now has exactly one answer — the Go
 * control plane — whatever the variable says, and every Prisma wallet writer
 * refuses to run, so the Prisma tables stay a read-only projection of the
 * control ledger.
 *
 * Unit tests cannot run a control plane, so the same variable still selects the
 * in-repo fixture ledger *inside test runs only*. That is a test fixture, not a
 * deployment mode: outside `NODE_ENV=test` / `BIOGENIUS_TEST_MODE=1` the branch
 * is unreachable and the variable is ignored.
 */

import { controlProxyEnabled } from "@/lib/control/config";

export type WalletAuthority = "control" | "fixture" | "local";

/** Thrown when a production process tries to move money through Prisma. */
export class PrismaWalletReadOnlyError extends Error {
  constructor(readonly operation: string) {
    super(`prisma_wallet_read_only:${operation}`);
    this.name = "PrismaWalletReadOnlyError";
  }
}

function testMode(): boolean {
  return process.env.NODE_ENV === "test" || process.env.BIOGENIUS_TEST_MODE === "1";
}

/**
 * Local sandbox checkout escape hatch.
 *
 * Go v2 only accepts live receipts, so a sandbox order is not representable
 * under the control authority. Developers still need to exercise checkout and
 * completion without a Go ledger, so an explicit opt-in moves the whole process
 * onto the in-repo fixture ledger. It is ignored in production and whenever live
 * payments are enabled, so it cannot weaken a real deployment: with the flag
 * unset (the default) or NODE_ENV=production, authority stays `control`.
 */
function sandboxUnderControlEnabled(): boolean {
  if (process.env.PAYMENT_ALLOW_SANDBOX_UNDER_CONTROL !== "1") return false;
  if (process.env.NODE_ENV === "production") return false;
  if (process.env.LIVE_PAYMENTS === "1") return false;
  return true;
}

export function walletAuthority(): WalletAuthority {
  if (sandboxUnderControlEnabled()) return "fixture";
  // Explicit single-ledger local mode. Used only while the Go control service
  // is unavailable; every writer still goes through one Prisma ledger.
  if (!controlProxyEnabled() && process.env.BIOGENIUS_LOCAL_WALLET === "1") return "local";
  if (!testMode()) return "control";
  return controlProxyEnabled() ? "control" : "fixture";
}

/** Value stamped on bills/orders: `control` when Go owns the money, `local` in the fixture. */
export function walletAuthorityLabel(): "control" | "local" {
  return walletAuthority() === "control" ? "control" : "local";
}

export function prismaWalletIsReadOnly(): boolean {
  return walletAuthority() === "control";
}

/**
 * Guard for every Prisma wallet writer.
 *
 * Called at the top of each writer rather than at the call sites, so a new
 * caller cannot reintroduce a second ledger by forgetting to check.
 */
export function assertPrismaWalletWritable(operation: string): void {
  if (prismaWalletIsReadOnly()) throw new PrismaWalletReadOnlyError(operation);
}
