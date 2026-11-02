/** Install real prestart DDL only into a freshly created, owned test database. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { EXECUTION_GRANT_SQLITE_DDL } from "../../src/lib/agent/runtime/a1-execution-grant-schema";
import { OUTCOME_DISPATCH_DDL } from "../../src/lib/agent/runtime/runtime-execution-outcome-store";

type FixtureDb = { exec(sql:string):void; prepare(sql:string):{ get(...args:string[]):unknown } };
export function installPrestartFenceFixture(db:FixtureDb):void {
 const has=(table:string)=>!!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table);
 if(!has("AgentModelRegistrationReceipt")) db.exec(readFileSync(resolve("prisma/sql/20261030_a1_registration_receipt.sql"),"utf8"));
 if(!has("AgentExecutionGrant")) db.exec(EXECUTION_GRANT_SQLITE_DDL);
 if(!has("RuntimeExecutionOutcomeDispatchBinding")) db.exec(OUTCOME_DISPATCH_DDL);
 if(has("RuntimePrestartFailureFence")) throw new Error("fixture_prestart_table_must_be_absent");
 db.exec(readFileSync(resolve("prisma/sql/20261102_runtime_prestart_failure_fence.sql"),"utf8"));
}
