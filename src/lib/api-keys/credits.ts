/**
 * Public API prepaid-credits admission (WP7-b).
 *
 * The captured API docs say API usage draws on the workspace's prepaid credits
 * only, and that a workspace without credits receives
 * `400 invalid_request_error` with code `payment_required`
 * (`pages/api/errors.md`; the same code is used by the Biomni cost guard).
 *
 * BioAgent bills model turns from `UserWallet.availableFen`; the public API does
 * not start a billable turn for every operation, but creating a task, appending a
 * message or running a scientific review are the operations that would draw on
 * credits, so they are admitted only while the wallet is above the deployment
 * floor. This is the same floor as the Biomni gate (`BIOGENIUS_A1_MIN_WALLET_BALANCE_FEN`,
 * default ¥1), read from `biomni-cost-guard.ts` so the two limits cannot drift.
 */
import { biomniCostLimits } from "@/lib/agent/runtime/biomni-cost-guard";

export const PAYMENT_REQUIRED_CODE = "payment_required";

export type CreditsState =
  | { ok: true; availableFen: number; floorFen: number }
  | { ok: false; code: typeof PAYMENT_REQUIRED_CODE; availableFen: number; floorFen: number };

export type CreditsDb = {
  userWallet: { findUnique: (args: { where: { userId: string } }) => Promise<{ availableFen: number } | null> };
};

/**
 * A missing wallet means zero credits (never "unlimited"). A malformed balance
 * also fails closed.
 */
export async function publicApiCreditsState(
  userId: string,
  db: CreditsDb,
  env: NodeJS.ProcessEnv = process.env,
): Promise<CreditsState> {
  const floorFen = biomniCostLimits(env).minWalletBalanceFen;
  let availableFen = 0;
  try {
    const wallet = await db.userWallet.findUnique({ where: { userId } });
    if (wallet && Number.isSafeInteger(wallet.availableFen) && wallet.availableFen > 0) {
      availableFen = wallet.availableFen;
    }
  } catch {
    availableFen = 0;
  }
  if (availableFen < floorFen) {
    return { ok: false, code: PAYMENT_REQUIRED_CODE, availableFen, floorFen };
  }
  return { ok: true, availableFen, floorFen };
}
