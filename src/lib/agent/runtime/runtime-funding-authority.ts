/**
 * Server-owned production FundingEpoch authority pins.
 * Not an enable switch: missing/invalid pins keep fail-closed.
 * Rejects synthetic* sentinels so test fixture evidence cannot activate this path.
 * No injectable production callback; trustedEpoch hardwires this module.
 */
export type ProductionFundingAuthority = Readonly<{
  deploymentId: string;
  verificationRecordId: string;
}>;

function rejectSynthetic(value: string): boolean {
  const v = value.trim().toLowerCase();
  return !v || v === "synthetic" || v.startsWith("synthetic-") || v.startsWith("synthetic_");
}

/** Read deployment/verification pins from process env. Null means production path unavailable. */
export function readProductionFundingAuthority(): ProductionFundingAuthority | null {
  const deploymentId = (process.env.BIOGENIUS_FUNDING_DEPLOYMENT_ID ?? "").trim();
  const verificationRecordId = (process.env.BIOGENIUS_FUNDING_VERIFICATION_RECORD_ID ?? "").trim();
  if (rejectSynthetic(deploymentId) || rejectSynthetic(verificationRecordId)) return null;
  return Object.freeze({ deploymentId, verificationRecordId });
}

/** Independently re-check sealed evidence fields against server-owned pins (no callback). */
export function productionEvidenceMatches(
  evidence: Readonly<Record<string, unknown>>,
  authority: ProductionFundingAuthority,
): boolean {
  return (
    evidence.deploymentId === authority.deploymentId &&
    evidence.verificationRecordId === authority.verificationRecordId &&
    evidence.oldEntrypointsDisabled === true &&
    evidence.inFlightReconciled === true &&
    typeof evidence.deploymentId === "string" &&
    typeof evidence.verificationRecordId === "string" &&
    evidence.deploymentId.length > 0 &&
    evidence.verificationRecordId.length > 0
  );
}

type EpochRow = {
  epochId: string;
  protocol: string;
  authority: string;
  scopeJson: string;
  evidenceJson: string;
  evidenceDigest: string;
  state: string;
};

/**
 * Find the unique active epoch bound to owner/project and server deployment pins.
 * Caller must re-validate inside the write transaction via trustedEpoch.
 */
export function selectUniqueProductionEpochId(
  rows: readonly EpochRow[],
  identity: Readonly<{ userId: string; projectId: string }>,
  authority: ProductionFundingAuthority,
): string {
  const matched: string[] = [];
  for (const row of rows) {
    if (row.state !== "active" || row.protocol !== "local-funding-origin-v1" || row.authority !== "local") continue;
    let scope: unknown;
    let evidence: unknown;
    try {
      scope = JSON.parse(row.scopeJson);
      evidence = JSON.parse(row.evidenceJson);
    } catch {
      continue;
    }
    if (!scope || typeof scope !== "object" || Array.isArray(scope)) continue;
    if (!evidence || typeof evidence !== "object" || Array.isArray(evidence)) continue;
    const sc = scope as Record<string, unknown>;
    const ev = evidence as Record<string, unknown>;
    if (sc.version !== 1 || sc.userId !== identity.userId || sc.projectId !== identity.projectId) continue;
    if (!productionEvidenceMatches(ev, authority)) continue;
    matched.push(row.epochId);
  }
  if (matched.length !== 1) throw new Error("funding_epoch_unverified");
  return matched[0]!;
}
