import { prisma } from "@/lib/db";
import { a1GateMode } from "@/lib/agent/a1/gate-mode";
import { walletAuthority } from "@/lib/control/wallet-authority";
import { readSessionWallet } from "@/lib/control/billing";
import { sessionTokenFromRequest } from "@/lib/control/proxy";

/**
 * Biomni-gate cost protection (WP2-2).
 *
 * Upstream Biomni has no wallet pre-freeze: a turn runs and is metered
 * afterwards. Removing the approval/freeze step therefore also removes the last
 * moment at which "can this user afford this?" used to be answered. This module
 * puts that answer back, without changing the settlement ledger:
 *
 *  - a per-turn cost ceiling and a per-conversation (session) cost ceiling,
 *    both configurable and with code defaults;
 *  - a wallet floor: below it the A1 loop pauses and the refusal is reported
 *    with Biomni's `payment_required` semantics in user-facing Chinese;
 *  - the same balance pre-check before an HPC submit.
 *
 * Everything here is advisory *admission control*. It never writes money, never
 * freezes a wallet and never replaces the authoritative frozen/control freeze
 * path: the ledger checks inside `fundApprovedRuntime` / `freezeForPlanConfirm`
 * stay the only money authority.
 */

export const TURN_COST_LIMIT_ENV = "BIOGENIUS_A1_TURN_COST_LIMIT_FEN";
export const SESSION_COST_LIMIT_ENV = "BIOGENIUS_A1_SESSION_COST_LIMIT_FEN";
export const MIN_WALLET_BALANCE_ENV = "BIOGENIUS_A1_MIN_WALLET_BALANCE_FEN";

/** 1 积分 = 100 fen (see src/lib/money.ts). */
export const DEFAULT_TURN_COST_LIMIT_FEN = 20_000; // ¥200 / 回合
export const DEFAULT_SESSION_COST_LIMIT_FEN = 200_000; // ¥2,000 / 会话
export const DEFAULT_MIN_WALLET_BALANCE_FEN = 100; // ¥1 钱包下限

export const PAYMENT_REQUIRED_CODE = "payment_required";
export const TURN_COST_LIMIT_CODE = "a1_turn_cost_limit_exceeded";
export const SESSION_COST_LIMIT_CODE = "a1_session_cost_limit_exceeded";

export type BiomniCostLimits = {
  turnLimitFen: number;
  sessionLimitFen: number;
  minWalletBalanceFen: number;
};

/** Non-negative safe integer, else the code default. A typo must not block every turn. */
export function fenLimitFromEnv(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw.trim());
  return Number.isSafeInteger(value) && value >= 0 ? value : fallback;
}

export function biomniCostLimits(env: NodeJS.ProcessEnv = process.env): BiomniCostLimits {
  return {
    turnLimitFen: fenLimitFromEnv(env, TURN_COST_LIMIT_ENV, DEFAULT_TURN_COST_LIMIT_FEN),
    sessionLimitFen: fenLimitFromEnv(env, SESSION_COST_LIMIT_ENV, DEFAULT_SESSION_COST_LIMIT_FEN),
    minWalletBalanceFen: fenLimitFromEnv(env, MIN_WALLET_BALANCE_ENV, DEFAULT_MIN_WALLET_BALANCE_FEN),
  };
}

function credits(fen: number): string {
  return (fen / 100).toFixed(2);
}

/**
 * Biomni-consistent "no balance" refusal.
 *
 * The public API contract calls this state `payment_required`; the message is
 * the Chinese copy a researcher sees. The frozen path keeps throwing the
 * pre-existing `InsufficientBalanceError` (also Chinese) untouched.
 */
export class PaymentRequiredError extends Error {
  readonly code = PAYMENT_REQUIRED_CODE;
  readonly needFen: number;
  readonly availableFen: number;
  constructor(needFen: number, availableFen: number) {
    super(`余额不足：本次至少需要 ${credits(Math.max(0, needFen))} 积分，当前可用 ${credits(Math.max(0, availableFen))} 积分。请充值后重试。`);
    this.name = "PaymentRequiredError";
    this.needFen = needFen;
    this.availableFen = availableFen;
  }
}

/** A configured spend cap refused the turn; the message is already user-facing. */
export class CostLimitError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "CostLimitError";
    this.code = code;
  }
}

export type BiomniFundingDecision = {
  limits: BiomniCostLimits;
  estimateFen: number;
  sessionSpentFen: number;
  walletAvailableFen: number | null;
  /** False when the authoritative ledger could not be read (check skipped). */
  walletFloorChecked: boolean;
};

type CostGuardDb = {
  agentRun: Pick<typeof prisma.agentRun, "findMany">;
  taskBill: Pick<typeof prisma.taskBill, "aggregate">;
  userWallet: Pick<typeof prisma.userWallet, "findUnique">;
};

/**
 * Settled usage already charged to this conversation's session.
 *
 * Only `usage` bills count: a conversation may still hold frozen-era bills from
 * before the gate switched, and those already cleared their own wallet authority.
 */
export async function conversationUsageSpentFen(input: {
  userId: string;
  conversationId?: string | null;
  db?: CostGuardDb;
}): Promise<number> {
  // A session limit without a conversation binding would have to count every
  // unbound run of the user, so it is not applied instead of guessed.
  if (!input.conversationId) return 0;
  const db = input.db ?? prisma;
  const runs = await db.agentRun.findMany({
    where: { userId: input.userId, conversationId: input.conversationId },
    select: { billingJobId: true },
  });
  const jobIds = runs.map((run) => run.billingJobId).filter((id): id is string => typeof id === "string" && id.length > 0);
  if (jobIds.length === 0) return 0;
  const aggregate = await db.taskBill.aggregate({
    where: {
      userId: input.userId,
      jobId: { in: jobIds },
      status: { in: ["settled", "forfeit"] },
      billingAuthority: "usage",
    },
    _sum: { actualFen: true },
  });
  const spent = aggregate._sum.actualFen ?? 0;
  return Number.isSafeInteger(spent) && spent > 0 ? spent : 0;
}

/**
 * The wallet balance the balance floor must use.
 *
 * With the fixture/local authority the Prisma wallet IS the ledger. With the
 * control authority it is only a projection that the Go ledger is not obliged
 * to keep current, so the check reads the authenticated session wallet instead;
 * when the request carries no session (or the read fails) the floor is skipped
 * rather than guessed — the authoritative freeze/settlement path still runs.
 */
async function authoritativeAvailableFen(input: {
  userId: string;
  request?: Request;
  db: CostGuardDb;
}): Promise<number | null> {
  if (walletAuthority() === "control") {
    if (!input.request) return null;
    if (!sessionTokenFromRequest(input.request)) return null;
    try {
      return (await readSessionWallet(input.request)).availableFen;
    } catch {
      return null;
    }
  }
  const wallet = await input.db.userWallet.findUnique({ where: { userId: input.userId } });
  return wallet?.availableFen ?? 0;
}

/**
 * Admission gate for one biomni-gated runtime turn.
 *
 * Throws `PaymentRequiredError`/`CostLimitError` before any financial write is
 * attempted, so a refused turn leaves no Job, TaskBill, freeze or event behind.
 * Returns the decision it made for tests/logging.
 */
export async function assertBiomniRunFundingAllowed(input: {
  userId: string;
  conversationId?: string | null;
  estimateFen: number;
  request?: Request;
  env?: NodeJS.ProcessEnv;
  db?: CostGuardDb;
}): Promise<BiomniFundingDecision> {
  const db = input.db ?? prisma;
  const limits = biomniCostLimits(input.env);
  const estimateFen = Number.isSafeInteger(input.estimateFen) && input.estimateFen > 0 ? input.estimateFen : 0;

  if (estimateFen > limits.turnLimitFen) {
    throw new CostLimitError(
      TURN_COST_LIMIT_CODE,
      `单回合费用超出上限：本次预计 ${credits(estimateFen)} 积分，单回合上限 ${credits(limits.turnLimitFen)} 积分。请拆分任务后重试。`,
    );
  }

  const walletAvailableFen = await authoritativeAvailableFen({ userId: input.userId, request: input.request, db });
  if (walletAvailableFen !== null && walletAvailableFen < limits.minWalletBalanceFen) {
    throw new PaymentRequiredError(limits.minWalletBalanceFen, walletAvailableFen);
  }

  const sessionSpentFen = await conversationUsageSpentFen({ userId: input.userId, conversationId: input.conversationId, db });
  if (input.conversationId && sessionSpentFen + estimateFen > limits.sessionLimitFen) {
    throw new CostLimitError(
      SESSION_COST_LIMIT_CODE,
      `单会话累计费用超出上限：已用 ${credits(sessionSpentFen)} 积分，本次预计 ${credits(estimateFen)} 积分，单会话上限 ${credits(limits.sessionLimitFen)} 积分。请新建会话或充值后调整预算。`,
    );
  }

  return { limits, estimateFen, sessionSpentFen, walletAvailableFen, walletFloorChecked: walletAvailableFen !== null };
}

/** True when one settled turn exceeded the per-turn ceiling (settlement observability). */
export function biomniTurnLimitExceeded(actualFen: number, env: NodeJS.ProcessEnv = process.env): boolean {
  return Number.isSafeInteger(actualFen) && actualFen > biomniCostLimits(env).turnLimitFen;
}

/**
 * HPC pre-check before a submit under the biomni gate.
 *
 * The Go/Prisma freeze inside `confirmAndSubmit` remains the authoritative
 * check; this only fails fast and in Chinese before the scheduler is touched.
 * Outside `biomni` the frozen path already answers with 402 at freeze time, so
 * this function is a no-op there.
 */
export async function assertHpcWalletPrecheck(input: {
  userId: string;
  estimateFen: number;
  request?: Request;
  db?: CostGuardDb;
}): Promise<void> {
  if (a1GateMode() !== "biomni") return;
  const needFen = Number.isSafeInteger(input.estimateFen) && input.estimateFen > 0 ? input.estimateFen : 0;
  if (needFen === 0) return;
  let availableFen: number;
  if (walletAuthority() === "control") {
    if (!input.request || !sessionTokenFromRequest(input.request)) return;
    try {
      availableFen = (await readSessionWallet(input.request)).availableFen;
    } catch {
      // A pre-check must never block a submit whose authoritative freeze the Go
      // ledger can still answer for. Fall through to the real freeze.
      return;
    }
  } else {
    const db = input.db ?? prisma;
    const wallet = await db.userWallet.findUnique({ where: { userId: input.userId } });
    availableFen = wallet?.availableFen ?? 0;
  }
  if (availableFen < needFen) throw new PaymentRequiredError(needFen, availableFen);
}
