import type { Binding, Grant, GrantDatabase } from "./a1-execution-grant-store";
import { approvedContentDigest, approvedContentJson, validateApprovedContent } from "./a1-approved-content";
import { verifyA1ModelPolicy } from "./a1-model-policy";
import type { RegistrationBindingV3 } from "./a1-model-registration";

/** Partial only: DB has no frozen registration routing authority. Never sufficient for admission. */
export type PersistedRegistrationContentBinding = Pick<RegistrationBindingV3,
  "runId" | "revisionId" | "policyHash" | "model" | "configVersion" | "inputHash" | "approvedContentDigest"> & { policyValidUntil: string };
type Approval = Parameters<typeof verifyA1ModelPolicy>[0];
export async function loadPersistedRegistrationContentBinding(
  db: GrantDatabase, identity: Binding,
): Promise<PersistedRegistrationContentBinding> {
  return db.transaction(async tx => {
    const fail = (): never => { throw new Error("a1_registration_persisted_binding_invalid"); };
    const grants = await tx.query<Grant>("SELECT * FROM AgentExecutionGrant WHERE runId=? AND revisionId=?", identity.runId, identity.revisionId);
    if (grants.length !== 1) return fail();
    const g = grants[0];
    if (Object.entries(identity).some(([k,v]) => g[k as keyof Grant] !== v)) return fail();
    const m = validateApprovedContent(JSON.parse(g.manifestJson));
    if (Object.entries(identity).some(([k,v]) => m[k as keyof typeof m] !== v)
      || approvedContentJson(m) !== g.manifestJson || approvedContentDigest(m) !== g.approvedContentDigest) return fail();
    const rows = await tx.query<NonNullable<Approval>>("SELECT runId,revisionId,revision,userId,projectId,inputHash,configVersion,configHash,policyJson,policyHash FROM AgentModelApproval WHERE runId=?", identity.runId);
    if (rows.length !== 1) return fail();
    const a = {...rows[0], revision: Number(rows[0].revision), configVersion: Number(rows[0].configVersion)};
    if (!Number.isSafeInteger(a.revision) || a.revision < 1 || !Number.isSafeInteger(a.configVersion) || a.configVersion < 1) return fail();
    verifyA1ModelPolicy(a, {...identity, revision: m.revision, inputHash: m.inputHash});
    if (m.modelPolicyDigest !== a.policyHash) return fail();
    const snapshot = JSON.parse(a.policyJson);
    return {runId:m.runId,revisionId:m.revisionId,policyHash:a.policyHash,model:snapshot.policy.model,
      configVersion:a.configVersion,inputHash:m.inputHash,approvedContentDigest:g.approvedContentDigest,policyValidUntil:snapshot.policy.validUntil};
  });
}

