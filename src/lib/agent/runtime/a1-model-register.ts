import type { GrantSql } from "./a1-execution-grant-store";
import type { EffectContext } from "./a1-effect-admission";
import { readGuardianModelBootstrap } from "./a1-model-bootstrap";
import { expectedModelRegistration, readBoundModelRegistration } from "./a1-model-registration-store";

export const MODEL_REGISTER_FIELDS = ["ledgerInstanceId", "registrationDigest", "modelPolicyHash", "approvedContentDigest", "contextRegistryDigest", "providerProfileDigest"] as const;
export type ModelRegistrationCommand = Record<typeof MODEL_REGISTER_FIELDS[number], string>;

/** Records an authenticated guardian observation, not independent usage or cleanup proof. */
export async function registerGuardianModel(tx: GrantSql, context: EffectContext, deploymentId: string, command: ModelRegistrationCommand) {
  if (Object.keys(command).length!==MODEL_REGISTER_FIELDS.length || MODEL_REGISTER_FIELDS.some(k=>typeof command[k]!=="string" || !/^[a-f0-9]{64}$/.test(command[k]))) throw Error("model_registration_invalid");
  const policy=await readGuardianModelBootstrap(tx,context,deploymentId);
  const expected=expectedModelRegistration(policy);
  if (MODEL_REGISTER_FIELDS.some(k=>command[k]!==expected[k])) throw Error("model_registration_conflict");
  const existing=await readBoundModelRegistration(tx,policy), now=Date.now();
  if (!Number.isSafeInteger(now) || now<policy.serverNowMs || now>=policy.leaseUntil) throw Error("model_registration_lease_expired");
  if (!existing) {
    await tx.execute("INSERT INTO main.A1ModelRegistration VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      expected.dispatchId,expected.runId,expected.revisionId,expected.bindingJson,expected.bindingDigest,expected.ledgerInstanceId,
      expected.modelPolicyHash,expected.approvedContentDigest,expected.contextRegistryDigest,expected.providerProfileDigest,
      expected.registrationDigest,expected.deploymentId,expected.configVersion,expected.configHash,now);
    if (!await readBoundModelRegistration(tx,policy)) throw Error("model_registration_missing");
  }
  return {schema:1,action:existing?"reconcile":"registered",dispatchId:context.dispatchId,...command};
}
