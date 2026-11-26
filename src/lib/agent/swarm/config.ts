/**
 * Deployment ceilings for one swarm run.
 *
 * The plan language allows up to `MAX_AGENTS_PER_SWARM` (1000, matching the
 * upstream beta). That is a *schema* limit. What a deployment is willing to pay
 * for is an operations decision, so the ceiling comes from the environment and is
 * never inferred from the plan itself. `SwarmRun.maxAgents` is the promise made at
 * approval time; dispatch clamps to it and reports the clamp instead of silently
 * shrinking the run.
 *
 * Defaults are deliberately far below 1000: 1000 agents is not a capability we
 * have demonstrated, it is a bill we would have to pay.
 */
import { MAX_AGENTS_PER_SWARM, MAX_CONCURRENT_AGENTS } from "./plan";

export const SWARM_DEFAULT_MAX_AGENTS = 60;
export const SWARM_DEFAULT_CONCURRENCY = MAX_CONCURRENT_AGENTS;
export const SWARM_DEFAULT_MAX_ROUNDS = 5;
/** Upper bound on rounds regardless of configuration: a run that keeps cycling is a bug, not a feature. */
export const SWARM_HARD_MAX_ROUNDS = 20;

export interface SwarmCaps {
  /** Agents one run may be approved for. */
  maxAgents: number;
  /** Members allowed to be `running` at the same time. */
  concurrency: number;
  /** Rounds one run may take, counting the first. */
  maxRounds: number;
  /** Spend ceiling per member, in fen. */
  memberBudgetFen: number;
}

function boundedInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  const int = Math.floor(value);
  if (int < min) return min;
  if (int > max) return max;
  return int;
}

/**
 * Caps for this deployment. Read per request, so changing them needs a restart —
 * that is intentional: an approval should never be checked against a ceiling that
 * changed mid-flight.
 */
export function swarmCaps(env: NodeJS.ProcessEnv = process.env): SwarmCaps {
  return {
    maxAgents: boundedInt(env.BIOMNI_SWARM_MAX_AGENTS, SWARM_DEFAULT_MAX_AGENTS, 1, MAX_AGENTS_PER_SWARM),
    concurrency: boundedInt(env.BIOMNI_SWARM_CONCURRENCY, SWARM_DEFAULT_CONCURRENCY, 1, MAX_CONCURRENT_AGENTS),
    maxRounds: boundedInt(env.BIOMNI_SWARM_MAX_ROUNDS, SWARM_DEFAULT_MAX_ROUNDS, 1, SWARM_HARD_MAX_ROUNDS),
    memberBudgetFen: swarmMemberBudgetFen(env),
  };
}

/** Concurrency actually granted to a run: never more slots than the run has members to fill. */
export function grantedConcurrency(maxAgents: number, caps: SwarmCaps): number {
  return Math.max(1, Math.min(caps.concurrency, maxAgents));
}

/**
 * Per-member spend ceiling, in fen, when the run itself carries no `maxCostFen`.
 *
 * 50 fen = 10k tokens at the existing 1 fen / 200 tokens rate (`TOKENS_PER_FEN`),
 * which is a whole member answer with room to spare at the 1024-token default
 * completion ceiling. It is not a target: the existing runner converts the budget
 * into a hard token allowance and refuses the call up front when the prompt alone
 * would eat it.
 */
export const SWARM_DEFAULT_MEMBER_BUDGET_FEN = 50;
/** Operator-tunable hard ceiling for the per-member budget. */
export const SWARM_MEMBER_BUDGET_CEILING_FEN = 500;

export function swarmMemberBudgetFen(env: NodeJS.ProcessEnv = process.env): number {
  return boundedInt(env.BIOMNI_SWARM_MEMBER_BUDGET_FEN, SWARM_DEFAULT_MEMBER_BUDGET_FEN, 1, SWARM_MEMBER_BUDGET_CEILING_FEN);
}
