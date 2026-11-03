import { assertDispatchNotClosing } from "./a1-closing-seal-schema";
import type { GrantSql } from "./a1-execution-grant-store";
import { assertEffectContextBinding, type EffectContext } from "./a1-effect-admission";
import { validateApprovedContent, approvedContentJson, approvedContentDigest } from "./a1-approved-content";
import { verifyA1ModelPolicy } from "./a1-model-policy";
import { guardianModelBindingDigest } from "./a1-guardian-model-registration";
import { readGuardianModelDeploymentPin } from "./a1-model-deployment-pin";
import { readBoundModelRegistration } from "./a1-model-registration-store";

/** Authenticated same-writer read of frozen policy. It grants no model send. */
export async function readGuardianModelBootstrap(tx: GrantSql, context: EffectContext, deploymentId: string) {
  await assertEffectContextBinding(tx, context);
  await assertDispatchNotClosing(tx,context.dispatchId);
  const deploymentPin = await readGuardianModelDeploymentPin(tx, deploymentId);
  const grants = await tx.query<{ manifestJson: string; approvedContentDigest: string; workerLeaseUntil: number | bigint }>(
    `SELECT g.manifestJson,g.approvedContentDigest,r.workerLeaseUntil FROM AgentExecutionGrant g
     JOIN AgentRun r ON r.id=g.runId WHERE g.dispatchId=?`, context.dispatchId);
  if (grants.length !== 1) throw Error("model_bootstrap_binding_invalid");
  const grant = grants[0], manifest = validateApprovedContent(JSON.parse(grant.manifestJson));
  if (approvedContentJson(manifest) !== grant.manifestJson || approvedContentDigest(manifest) !== grant.approvedContentDigest) throw Error("model_bootstrap_binding_invalid");
  type ModelRow = NonNullable<Parameters<typeof verifyA1ModelPolicy>[0]>;
  const rows = await tx.query<ModelRow>("SELECT runId,revisionId,revision,userId,projectId,inputHash,configVersion,configHash,policyJson,policyHash FROM AgentModelApproval WHERE runId=?", manifest.runId);
  if (rows.length !== 1) throw Error("model_bootstrap_policy_missing");
  const row = rows[0];
  // Raw SQLite drivers can return BIGINTs; validate through the existing policy verifier.
  const model = { ...row, revision: Number(row.revision), configVersion: Number(row.configVersion) };
  verifyA1ModelPolicy(model, { runId: manifest.runId, revisionId: manifest.revisionId, revision: manifest.revision, userId: manifest.userId, projectId: manifest.projectId, inputHash: manifest.inputHash });
  if (model.policyHash !== manifest.modelPolicyDigest) throw Error("model_bootstrap_policy_mismatch");
  const policy = JSON.parse(model.policyJson);
  const binding = {
    runId: manifest.runId, revisionId: manifest.revisionId, revision: manifest.revision,
    userId: manifest.userId, projectId: manifest.projectId, dispatchId: context.dispatchId,
    executionId: context.executionId, instance: context.instance, startNonce: context.startNonce, epoch: context.epoch,
    guardianGeneration: context.guardianGeneration, storageGeneration: context.storageGeneration,
    requestDigest: context.requestDigest, approvedContentDigest: grant.approvedContentDigest, modelPolicyHash: model.policyHash,
  };
  const bindingDigest = guardianModelBindingDigest(binding);
  await readBoundModelRegistration(tx, { binding, bindingDigest, deploymentPin });
  const serverNowMs = Date.now(), nodeLease = Number(grant.workerLeaseUntil);
  const leaseUntil = Math.min(context.leaseUntil, nodeLease, Date.parse(policy.policy.validUntil));
  if (!Number.isSafeInteger(serverNowMs) || serverNowMs < context.now || !Number.isSafeInteger(nodeLease)
    || !Number.isSafeInteger(leaseUntil) || leaseUntil <= serverNowMs || leaseUntil - serverNowMs > 30_000) throw Error("model_bootstrap_lease_expired");
  return { schema: 1, action: "model_policy", binding, bindingDigest, deploymentPin, policyJson: model.policyJson,
    policyHash: model.policyHash, serverNowMs, leaseUntil, leaseDurationMs: leaseUntil - serverNowMs };
}
