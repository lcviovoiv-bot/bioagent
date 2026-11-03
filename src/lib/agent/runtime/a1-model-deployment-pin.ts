import { createHash } from "node:crypto";
import type { GrantSql } from "./a1-execution-grant-store";
import { parseAuthorityJson } from "./a1-strict-json";
import { GUARDIAN_MODEL_LEDGER_SCHEMA } from "./a1-guardian-model-registration";

const fields = ["schema", "status", "ledgerSchemaId", "ledgerInstanceId", "contextRegistryDigest", "providerProfileDigest"];
const hex = /^[a-f0-9]{64}$/;

/** Only the authenticated dispatch-bound principal selects deploymentId. */
export async function readGuardianModelDeploymentPin(tx: GrantSql, deploymentId: string) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}$/.test(deploymentId)) throw Error("model_deployment_pin_invalid");
  const rows = await tx.query<{ version: number | bigint; valueJson: string }>(
    "SELECT version,valueJson FROM PlatformConfig WHERE namespace=? AND key=?", "a1-guardian-model", deploymentId);
  if (rows.length !== 1) throw Error("model_deployment_pin_missing");
  const row = rows[0], configVersion = Number(row.version);
  if (!Number.isSafeInteger(configVersion) || configVersion < 1 || typeof row.valueJson !== "string"
    || Buffer.byteLength(row.valueJson, "utf8") > 4096) throw Error("model_deployment_pin_invalid");
  const parsed = parseAuthorityJson(row.valueJson);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw Error("model_deployment_pin_invalid");
  const value = parsed as Record<string, unknown>;
  if (Object.keys(value).length !== fields.length || Object.keys(value).some(key => !fields.includes(key))
    || value.schema !== 1 || value.status !== "active" || value.ledgerSchemaId !== GUARDIAN_MODEL_LEDGER_SCHEMA) throw Error("model_deployment_pin_invalid");
  for (const key of ["ledgerInstanceId", "contextRegistryDigest", "providerProfileDigest"]) {
    if (typeof value[key] !== "string" || !hex.test(value[key]) || value[key].length !== 64) throw Error("model_deployment_pin_invalid");
  }
  return { schema: 1 as const, deploymentId, configVersion,
    configHash: createHash("sha256").update(row.valueJson, "utf8").digest("hex"),
    ledgerSchemaId: GUARDIAN_MODEL_LEDGER_SCHEMA,
    ledgerInstanceId: value.ledgerInstanceId as string,
    contextRegistryDigest: value.contextRegistryDigest as string,
    providerProfileDigest: value.providerProfileDigest as string };
}
