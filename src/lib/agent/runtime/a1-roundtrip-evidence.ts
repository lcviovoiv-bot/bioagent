/**
 * Acceptance contract for the A1 "three real tool round-trips" evidence (T05).
 *
 * The v49 corpus shows why this has to be a contract and not a prose checklist:
 * a run receipt can carry a run id, run events and a settled bill while its
 * `providerRequests` is null and the model usage summary carries no run id at
 * all. Either half alone looks like success; together they prove nothing.
 *
 * Callers must pass one object assembled from a *single* run. Every check below
 * fails closed: an absent field is a failure, never "unknown, accept".
 */

export type A1Round = { language: string };

export type A1Usage = {
  /** Run this usage belongs to. Missing ids make the evidence unverifiable. */
  runId?: string | null;
  calls: number;
  committedCostMicrofen: number;
  runClosed: boolean;
  reconciliationReady: boolean;
};

export type A1RoundtripEvidence = {
  runId: string;
  rounds: A1Round[];
  providerRequests: number | null;
  usage: A1Usage | null;
  /** Optional negative case: the run must stop for a diagnosable budget reason. */
  budgetStop?: { runStatus: string; errorCode: string | null } | null;
};

export type A1Verdict = { pass: boolean; reasons: string[] };

const MIN_ROUNDS = 3;

export function evaluateA1Roundtrip(evidence: A1RoundtripEvidence): A1Verdict {
  const reasons: string[] = [];
  const rounds = Array.isArray(evidence.rounds) ? evidence.rounds : [];
  const usage = evidence.usage;

  if (!evidence.runId) reasons.push("missing_run_id");
  if (rounds.length < MIN_ROUNDS) reasons.push(`fewer_than_${MIN_ROUNDS}_rounds:${rounds.length}`);

  if (!usage) {
    reasons.push("missing_usage");
  } else {
    // The binding is the point: usage that cannot be attributed to this run is
    // not evidence for this run.
    if (!usage.runId || usage.runId !== evidence.runId) reasons.push("usage_not_bound_to_run");
    if (evidence.providerRequests === null) reasons.push("provider_requests_not_exposed");
    else if (evidence.providerRequests !== rounds.length + 1) {
      reasons.push(`provider_requests_mismatch:${evidence.providerRequests}!=${rounds.length + 1}`);
    }
    if (usage.calls !== rounds.length + 1) reasons.push(`usage_calls_mismatch:${usage.calls}`);
    if (!(usage.committedCostMicrofen > 0)) reasons.push("usage_cost_not_committed");
    if (!usage.runClosed) reasons.push("run_not_closed");
    if (!usage.reconciliationReady) reasons.push("reconciliation_not_ready");
  }

  if (evidence.budgetStop) {
    // A budget stop that reports success is the exact failure T05 forbids.
    if (evidence.budgetStop.runStatus === "completed") reasons.push("budget_stop_reported_success");
    if (!evidence.budgetStop.errorCode) reasons.push("budget_stop_without_error_code");
  }

  return { pass: reasons.length === 0, reasons };
}
