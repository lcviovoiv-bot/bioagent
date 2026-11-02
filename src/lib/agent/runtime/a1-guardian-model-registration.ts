import { createHash } from "node:crypto";

// Public identity metadata only. These digests are not signatures, model-send
// authority, or proof that the remote ledger has actually persisted a record.
export const GUARDIAN_MODEL_LEDGER_SCHEMA = "model-ledger-guardian-v1";
const bindingFields = ["runId", "revisionId", "revision", "userId", "projectId", "dispatchId", "executionId", "instance", "startNonce", "epoch", "guardianGeneration", "storageGeneration", "requestDigest", "approvedContentDigest", "modelPolicyHash"] as const;
const digestFields = new Set(["guardianGeneration", "storageGeneration", "requestDigest", "approvedContentDigest", "modelPolicyHash"]);
const registrationFields = ["schema", "ledgerSchemaId", "ledgerInstanceId", "bindingDigest", "modelPolicyHash", "approvedContentDigest", "contextRegistryDigest", "providerProfileDigest"] as const;
const hex = /^[0-9a-f]{64}$/;

function exactObject(value: unknown, fields: readonly string[], error: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw Error(error);
  const keys = Reflect.ownKeys(value);
  if (keys.length !== fields.length || keys.some(key => typeof key !== "string" || !fields.includes(key))) throw Error(error);
  // No getters/toJSON or inherited values can change the bytes during hashing.
  for (const key of fields) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) throw Error(error);
  }
  return value as Record<string, unknown>;
}

function unicodeString(value: unknown): value is string {
  if (typeof value !== "string" || [...value].length < 1 || [...value].length > 256) return false;
  // JSON.stringify escapes lone surrogates; Python strict UTF-8 rejects them.
  for (const point of value) {
    const code = point.codePointAt(0)!;
    if (code >= 0xd800 && code <= 0xdfff) return false;
  }
  return true;
}

function digest(value: Record<string, unknown>, fields: readonly string[]): string {
  const canonical = Object.fromEntries([...fields].sort().map(key => [key, value[key]]));
  return createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex");
}

/** Caller must derive this binding from authenticated database authority. */
export function guardianModelBindingDigest(binding: unknown): string {
  const value = exactObject(binding, bindingFields, "model_binding_invalid");
  for (const key of bindingFields) {
    const entry = value[key];
    if (key === "epoch" || key === "revision") {
      if (!Number.isSafeInteger(entry) || Number(entry) < 1) throw Error("model_binding_invalid");
    } else if (!unicodeString(entry) || (digestFields.has(key) && !hex.test(entry))) {
      throw Error("model_binding_invalid");
    }
  }
  return digest(value, bindingFields);
}

export function guardianModelRegistrationDigest(metadata: unknown): string {
  const value = exactObject(metadata, registrationFields, "model_registration_invalid");
  if (value.schema !== 1 || value.ledgerSchemaId !== GUARDIAN_MODEL_LEDGER_SCHEMA) throw Error("model_registration_invalid");
  for (const key of registrationFields) {
    if (key === "schema" || key === "ledgerSchemaId") continue;
    if (typeof value[key] !== "string" || !hex.test(value[key])) throw Error("model_registration_invalid");
  }
  return digest(value, registrationFields);
}
