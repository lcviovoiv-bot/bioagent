import type { GrantSql } from "./a1-execution-grant-store";
import { guardianModelRegistrationDigest, GUARDIAN_MODEL_LEDGER_SCHEMA } from "./a1-guardian-model-registration";

export const MODEL_REGISTRATION_DDL = `CREATE TABLE A1ModelRegistration (
 dispatchId TEXT NOT NULL PRIMARY KEY, runId TEXT NOT NULL, revisionId TEXT NOT NULL,
 bindingJson TEXT NOT NULL, bindingDigest TEXT NOT NULL,
 ledgerInstanceId TEXT NOT NULL, modelPolicyHash TEXT NOT NULL, approvedContentDigest TEXT NOT NULL,
 contextRegistryDigest TEXT NOT NULL, providerProfileDigest TEXT NOT NULL, registrationDigest TEXT NOT NULL,
 deploymentId TEXT NOT NULL, configVersion BIGINT NOT NULL CHECK(typeof(configVersion)='integer' AND configVersion BETWEEN 1 AND 9007199254740991),
 configHash TEXT NOT NULL, registeredAtMs BIGINT NOT NULL CHECK(typeof(registeredAtMs)='integer' AND registeredAtMs BETWEEN 0 AND 9007199254740991),
 UNIQUE(runId,revisionId),
 CHECK(length(bindingDigest)=64 AND bindingDigest NOT GLOB '*[^0-9a-f]*'),
 CHECK(length(ledgerInstanceId)=64 AND ledgerInstanceId NOT GLOB '*[^0-9a-f]*'),
 CHECK(length(modelPolicyHash)=64 AND modelPolicyHash NOT GLOB '*[^0-9a-f]*'),
 CHECK(length(approvedContentDigest)=64 AND approvedContentDigest NOT GLOB '*[^0-9a-f]*'),
 CHECK(length(contextRegistryDigest)=64 AND contextRegistryDigest NOT GLOB '*[^0-9a-f]*'),
 CHECK(length(providerProfileDigest)=64 AND providerProfileDigest NOT GLOB '*[^0-9a-f]*'),
 CHECK(length(registrationDigest)=64 AND registrationDigest NOT GLOB '*[^0-9a-f]*'),
 CHECK(length(configHash)=64 AND configHash NOT GLOB '*[^0-9a-f]*')
)`;
export const MODEL_REGISTRATION_TRIGGERS = [
 `CREATE TRIGGER A1ModelRegistration_no_update BEFORE UPDATE ON A1ModelRegistration BEGIN SELECT RAISE(ABORT,'model_registration_immutable'); END`,
 `CREATE TRIGGER A1ModelRegistration_no_delete BEFORE DELETE ON A1ModelRegistration BEGIN SELECT RAISE(ABORT,'model_registration_immutable'); END`,
 `CREATE TRIGGER A1ModelRegistration_no_replace BEFORE INSERT ON A1ModelRegistration WHEN EXISTS(SELECT 1 FROM A1ModelRegistration WHERE dispatchId=NEW.dispatchId OR (runId=NEW.runId AND revisionId=NEW.revisionId)) BEGIN SELECT RAISE(ABORT,'model_registration_immutable'); END`,
] as const;
const normalize = (s: string) => s.replace(/\bIF\s+NOT\s+EXISTS\b/gi, "").replace(/\s+/g, " ").trim().replace(/;$/, "");
export async function assertModelRegistrationSchema(tx: GrantSql) {
  for (const [type,name,sql] of [["table","A1ModelRegistration",MODEL_REGISTRATION_DDL], ...MODEL_REGISTRATION_TRIGGERS.map(sql=>["trigger",sql.split(" ")[2],sql])]) {
    const rows = await tx.query<{sql:string}>("SELECT sql FROM main.sqlite_master WHERE type=? AND name=?",type,name);
    if (rows.length !== 1 || normalize(rows[0].sql) !== normalize(sql)) throw Error("model_registration_schema_not_ready");
  }
  // TEMP objects can shadow main tables or attach triggers to them. Check both
  // object and target names with SQLite's case-insensitive identifier semantics.
  const shadows = await tx.query<{name:string}>(`
    SELECT name FROM temp.sqlite_master
    WHERE lower(tbl_name)=lower('A1ModelRegistration')
       OR lower(name) IN (
         SELECT lower(name) FROM main.sqlite_master
         WHERE lower(tbl_name)=lower('A1ModelRegistration')
       )`);
  if (shadows.length) throw Error("model_registration_schema_not_ready");
}

type PolicyProjection = {
  binding: {runId:string;revisionId:string;dispatchId:string;modelPolicyHash:string;approvedContentDigest:string};
  bindingDigest: string;
  deploymentPin: {deploymentId:string;configVersion:number;configHash:string;ledgerInstanceId:string;contextRegistryDigest:string;providerProfileDigest:string};
};
export function expectedModelRegistration(projection: PolicyProjection) {
  const b=projection.binding,p=projection.deploymentPin;
  const metadata={schema:1,ledgerSchemaId:GUARDIAN_MODEL_LEDGER_SCHEMA,ledgerInstanceId:p.ledgerInstanceId,bindingDigest:projection.bindingDigest,
    modelPolicyHash:b.modelPolicyHash,approvedContentDigest:b.approvedContentDigest,contextRegistryDigest:p.contextRegistryDigest,providerProfileDigest:p.providerProfileDigest};
  return {dispatchId:b.dispatchId,runId:b.runId,revisionId:b.revisionId,bindingJson:JSON.stringify(b),bindingDigest:projection.bindingDigest,
    ledgerInstanceId:p.ledgerInstanceId,modelPolicyHash:b.modelPolicyHash,approvedContentDigest:b.approvedContentDigest,
    contextRegistryDigest:p.contextRegistryDigest,providerProfileDigest:p.providerProfileDigest,registrationDigest:guardianModelRegistrationDigest(metadata),
    deploymentId:p.deploymentId,configVersion:p.configVersion,configHash:p.configHash};
}

/** A changed operator pin never silently replaces a registered ledger. */
export async function readBoundModelRegistration(tx: GrantSql, projection: PolicyProjection) {
  await assertModelRegistrationSchema(tx);
  const expected=expectedModelRegistration(projection);
  const rows=await tx.query<Record<string,unknown>>("SELECT * FROM main.A1ModelRegistration WHERE dispatchId=? OR (runId=? AND revisionId=?)",expected.dispatchId,expected.runId,expected.revisionId);
  if (!rows.length) return null;
  if (rows.length!==1 || Object.entries(expected).some(([k,v])=>(k==="configVersion"?Number(rows[0][k]):rows[0][k])!==v)) throw Error("model_registration_conflict");
  return rows[0];
}
