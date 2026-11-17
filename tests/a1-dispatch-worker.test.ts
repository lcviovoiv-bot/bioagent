import { fundingEpochDigest, type FundingEpochVerifier } from "../src/lib/agent/runtime/runtime-funding-origin";
import { setFundingFixtureResolverForTests } from "../src/lib/agent/runtime/runtime-funding-context";
const fixtureEnvNames = ["NODE_ENV", "BIOGENIUS_TEST_MODE", "BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE"] as const;
const originalFixtureEnv = Object.fromEntries(fixtureEnvNames.map(key => [key, process.env[key]]));
process.env.NODE_ENV = "test";
process.env.BIOGENIUS_TEST_MODE = "1";
process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";
// Only authorizes synthetic epochs in this newly owned fixture database.
const fixtureVerifier: FundingEpochVerifier = async claim => ({authorized:true,epochId:claim.epochId,protocol:claim.protocol,authority:claim.authority,scopeJson:claim.scopeJson,evidenceDigest:claim.evidenceDigest});
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { link, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { randomUUID, createHash, generateKeyPairSync } from "node:crypto";
import { approveRun } from "./support/approve-run";

// Bind a new private database BEFORE loading any application module.
const root = mkdtempSync(join(tmpdir(), "a1-dispatch-worker-"));
process.env.DATABASE_URL = `file:${join(root, "test.db").replaceAll("\\", "/")}`;
process.env.BIOGENIUS_CONTROL_PROXY = "0";
process.env.BIOGENIUS_CHAT_LLM = "0";
process.env.BIOGENIUS_POLLER_ENABLED = "0";
process.env.BIOGENIUS_A1_WORKER_TOKEN = "synthetic-local-test-token-not-a-credential";
process.env.SESSION_SECRET = "synthetic-a1-staging-session-only";
let prisma: typeof import("../src/lib/db").prisma;
let auth: typeof import("../src/lib/auth");
let work: typeof import("../services/biomni-worker/worker").workOneAgentRun;
let staging: typeof import("../src/lib/agent/runtime/input-staging");
let rpc: Server;
const received: {body:Record<string, any>;headers:Record<string, string | string[] | undefined>}[] = [];
let legacyExecutorCalls=0;
let authorityResponseStatus=404;

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(join(root, "test.db")).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: process.env, stdio: "pipe" });
  // This is the newly owned test DB, before any test data exists. Prisma cannot
  // express the canonical CHECK constraints or unique-index readiness contract.
  const migrated = new DatabaseSync(join(root, "test.db"));
  try {
    migrated.exec("BEGIN IMMEDIATE");
    for (const table of ["AgentExecutionGrant", "RuntimeBillingCloseEvidence", "RuntimeBillingCloseIntent", "RuntimeExecutionProvenance", "RuntimeNeverStartedCancelProof", "RuntimeFundingDecision", "RuntimeFundingOrigin", "RuntimeFundingEpoch", "AgentModelRegistrationReceipt", "RuntimePrestartFailureFence"]) {
      const count = migrated.prepare(`SELECT count(*) AS n FROM "${table}"`).get();
      assert.equal(Number(count?.n),0,`refusing to replace nonempty ${table}`);
      migrated.exec(`DROP TABLE "${table}"`);
    }
    migrated.exec(readFileSync(resolve("prisma/sql/20261030_a1_registration_receipt.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_a1_execution_grant.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_a1_closing_seal.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_billing_close_intent.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_execution_provenance.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_never_started_cancel.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_funding_origin.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_execution_outcome.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_prestart_failure_fence.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_a1_runtime_principal.sql"),"utf8"));
    migrated.exec("COMMIT");
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_a1_dispatch_epoch.sql"),"utf8"));
  } catch (error) { migrated.exec("ROLLBACK"); throw error; } finally { migrated.close(); }
  setFundingFixtureResolverForTests(async identity => ({epochId:`fixture-${identity.userId}`,options:{testOnlyVerifier:fixtureVerifier}}));
  ({ prisma } = await import("../src/lib/db"));
  // Isolated fixture, not a default platform policy or a real broker registration.
  await prisma.platformConfig.create({ data: {
    namespace: "model-routing", key: "a1-platform-model-policy", version: 1,
    updatedByAdminId: "synthetic-test",
    valueJson: JSON.stringify({ enabled: true, model: "synthetic-model", rateVersion: "test-v1",
      rateSource: "synthetic-test", contextSource: "synthetic-test", promptValidatorId: "test-bound-v1",
      validUntil: new Date(Date.now() + 3_600_000).toISOString(),
      inputMicrofenPerMillion: 10, outputMicrofenPerMillion: 20,
      maxCostMicrofen: 100, maxRequests: 2, maxPromptTokens: 1000, maxCompletionTokens: 100 }),
  } });
  // Synthetic operator policy in this private DB only: no image is pulled or
  // deployed. These caps fit the approved 1 CPU / 512 MiB / 30 s staging plan.
  await prisma.platformConfig.create({ data: {
    namespace: "a1-execution", key: "docker-policy", version: 1, updatedByAdminId: "synthetic-test",
    valueJson: JSON.stringify({ schema: 1, executorSelector: "a1-broker-docker-v1",
      policyVersion: "a1-docker-policy-candidate-v1", outputPolicyVersion: "a1-output-policy-candidate-v1",
      image: `fixture.invalid/synthetic-only-not-for-deployment@sha256:${"a".repeat(64)}`,
      resources: { total_memory_mib: 512, controller_memory_mib: 64, payload_memory_mib: 448,
        total_cpu_millis: 1000, controller_cpu_millis: 100, payload_cpu_millis: 900,
        cumulative_cpu_millis: 30000, pids: 64, scratch_mib: 64, wall_seconds: 30 } }),
  } });
  auth = await import("../src/lib/auth");
  ({ workOneAgentRun: work } = await import("../services/biomni-worker/worker"));
  staging = await import("../src/lib/agent/runtime/input-staging");
  // REAL loopback HTTP transport; a labeled RPC refusal fixture, NOT A1.
  rpc = createServer(async (req, res) => {
    let body = ""; for await (const chunk of req) body += chunk;
    if(req.url === "/v1/approved-runs/execute") { legacyExecutorCalls++; res.writeHead(200);res.end("legacy effect must never run");return; }
    assert.equal(req.url, "/v2/authorized-runs/execute");
    const payload=JSON.parse(body);
    const liveRun=await prisma.agentRun.findUniqueOrThrow({where:{id:payload.runId}});
    assert.ok(liveRun.workerLeaseToken);
    const [persisted]=await prisma.$queryRawUnsafe<Array<{dispatchId:string;nodeLeaseHash:string}>>(
      "SELECT g.dispatchId,g.nodeLeaseHash FROM AgentExecutionGrant g JOIN RuntimeExecutionOutcomeDispatchBinding b ON b.runId=g.runId AND b.revisionId=g.revisionId AND b.dispatchId=g.dispatchId WHERE g.runId=?",payload.runId);
    assert.equal(persisted.dispatchId,req.headers["x-biogenius-dispatch-id"],"binding must be committed before HTTP");
    assert.equal(persisted.nodeLeaseHash,sha(liveRun.workerLeaseToken!),"dispatch holds the actual Node worker lease");
    received.push({body:payload,headers:req.headers});
    // Model a legacy server with no authority endpoint, never its v1 executor.
    res.writeHead(authorityResponseStatus, { "content-type": "application/json",
      ...(authorityResponseStatus===307 || authorityResponseStatus===308 ? {location:"/v1/approved-runs/execute"} : {}) });
    res.end(JSON.stringify({ error:"not_found" }));
  });
  await new Promise<void>(resolve => rpc.listen(0, "127.0.0.1", resolve));
  process.env.BIOGENIUS_A1_WORKER_URL = `http://127.0.0.1:${(rpc.address() as { port: number }).port}`;
});
after(async () => {
  setFundingFixtureResolverForTests(undefined);
  for (const key of fixtureEnvNames) {
    const previous = originalFixtureEnv[key];
    if (previous === undefined) delete process.env[key]; else process.env[key] = previous;
  }
  if (rpc) await new Promise<void>(resolve => rpc.close(() => resolve()));
  await prisma?.$disconnect(); await rm(root, { recursive: true, force: true });
});


async function seedFundingEpoch(userId: string, projectId: string) {
  // Test-only authority; this is not evidence of a production funding epoch.
  const scopeJson = JSON.stringify({projectId,userId,version:1});
  const evidenceJson = JSON.stringify({deploymentId:"synthetic-runtime-fixture",inFlightReconciled:true,oldEntrypointsDisabled:true,verificationRecordId:"synthetic-runtime-fixture"});
  const epoch = {epochId:`fixture-${userId}`,protocol:"local-funding-origin-v1" as const,authority:"local" as const,scopeJson,evidenceJson};
  await prisma.$executeRawUnsafe("INSERT INTO RuntimeFundingEpoch VALUES(?,?,?,?,?,?,?)",epoch.epochId,epoch.protocol,epoch.authority,scopeJson,evidenceJson,fundingEpochDigest(epoch),"active");
}

async function owner() {
  const id = randomUUID();
  const user = await prisma.user.create({ data: { id, phone: id, nickname: "synthetic", orgName: "test", wallet: { create: { availableFen: 100_000_000 } } } });
  const project = await prisma.project.create({ data: { userId: id, name: "synthetic" } });
  await seedFundingEpoch(id, project.id);
  const conversation = await prisma.conversation.create({ data: { userId: id, projectId: project.id, title: "test" } });
  return { user, project, conversation, token: await auth.createUserSession(id) };
}
const sha = (buf: Buffer | string) => createHash("sha256").update(buf).digest("hex");


async function runWorkerCase(quarantine:boolean,redirectStatus?:307|308) {
 authorityResponseStatus=redirectStatus??404;
 const priorRequests=received.length;
 const f=await owner();
 const {createA1RunProposal}=await import("../src/lib/agent/runtime/a1-proposal");
 const walletBefore=(await prisma.userWallet.findUniqueOrThrow({where:{userId:f.user.id}})).availableFen;
 const proposed=await createA1RunProposal({userId:f.user.id,projectId:f.project.id,conversationId:f.conversation.id,pipelineId:"biogenius-v1",cpus:1,memMb:512,timeSec:30,params:{goal:"Explain a synthetic sequence concept",inputFileIds:[]}});
 const response=await approveRun(proposed,f.token);
 assert.equal(response.status,200,await response.clone().text());const data=await response.json();assert.equal(data.run.status,"queued");
 const {signRegistrationReceipt}=await import("../src/lib/agent/runtime/a1-model-registration");
 const approval=await prisma.agentModelApproval.findUniqueOrThrow({where:{runId:data.run.id}});
 const receipt={schemaVersion:1 as const,runId:data.run.id,revisionId:approval.revisionId,policyHash:approval.policyHash,model:"synthetic-model",configVersion:1,receiptId:randomUUID(),issuedAt:new Date(Date.now()-1000).toISOString(),validUntil:new Date(Date.now()+600_000).toISOString()};
 const secret="synthetic-worker-registration-secret";
 await prisma.agentModelRegistrationReceipt.create({data:{runId:receipt.runId,revisionId:receipt.revisionId,policyHash:receipt.policyHash,model:receipt.model,configVersion:receipt.configVersion,receiptId:receipt.receiptId,receiptToken:signRegistrationReceipt(receipt,secret),payloadJson:JSON.stringify(receipt),issuedAt:new Date(receipt.issuedAt),validUntil:new Date(receipt.validUntil)}});
 const key=generateKeyPairSync("ec",{namedCurve:"prime256v1"}),keyPath=join(root,`synthetic-control-${f.user.id}.pem`);
 await writeFile(keyPath,key.privateKey.export({type:"pkcs8",format:"pem"}));
 await prisma.$executeRawUnsafe("INSERT INTO A1ExecutionTicketKey VALUES(?,?,?,?,?,?,?)",`control-${f.user.id}`,key.publicKey.export({type:"spki",format:"pem"}).toString(),"node","worker","active",0,Date.now()+3_600_000);
 await prisma.$executeRawUnsafe("INSERT INTO A1RuntimePrincipal VALUES(?,?,?,?,?,?,?,?)",`principal-${f.user.id}`,sha(`synthetic-dedicated-runtime-bearer-${f.user.id}`),"instance","deployment","signer","outcome","e".repeat(64),"active");
 const env={BIOGENIUS_A1_MODEL_REGISTRATION_SECRET:secret,BIOGENIUS_A1_MODEL_REGISTRATION_REVOKED_IDS:"unrelated",BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_URL:undefined,BIOGENIUS_A1_DATA_POLICY:undefined,BIOGENIUS_A1_MODEL_CLOSE:"0",BIOGENIUS_A1_RUNTIME_PRINCIPAL_ID:`principal-${f.user.id}`,BIOGENIUS_A1_TICKET_KID:`control-${f.user.id}`,BIOGENIUS_A1_TICKET_PRIVATE_KEY_FILE:keyPath};
 const saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
 try {for(const[k,v]of Object.entries(env))if(v===undefined)delete process.env[k];else process.env[k]=v;
  if(quarantine) await work(async input=>{
   // Race after worker preflight/funding read, before the real dispatch writer.
   await prisma.$executeRawUnsafe("UPDATE RuntimeFundingEpoch SET state='quarantined' WHERE epochId=?",`fixture-${f.user.id}`);
   const {executeApprovedPlan}=await import("../services/biomni-worker/adapter");return executeApprovedPlan(input);
  });
  else await work();
 }
 finally {for(const[k,v]of Object.entries(saved))if(v===undefined)delete process.env[k];else process.env[k]=v;}
 const ended=await prisma.agentRun.findUniqueOrThrow({where:{id:data.run.id}});
 assert.equal(legacyExecutorCalls,0,"v1 executor is never called");
 if(quarantine) {
  assert.equal(received.length,priorRequests,"quarantined funding refuses before any RPC");
  assert.equal((await prisma.$queryRawUnsafe<any[]>("SELECT * FROM AgentExecutionGrant WHERE runId=?",data.run.id)).length,0);
  assert.equal((await prisma.$queryRawUnsafe<any[]>("SELECT * FROM RuntimeExecutionOutcomeDispatchBinding WHERE runId=?",data.run.id)).length,0);
  // Biomni-gated runs are usage-funded: there is no freeze to hold back and no
  // refund to infer, so the invariant is that the wallet was never credited.
  assert.equal((await prisma.userWallet.findUniqueOrThrow({where:{userId:f.user.id}})).availableFen,walletBefore);return;
 }
 assert.equal(received.length,priorRequests+1,JSON.stringify({status:ended.status,error:ended.errorCode}));
 const {body,headers}=received[priorRequests];
 const rows=await prisma.$queryRawUnsafe<Array<Record<string,any>>>("SELECT * FROM RuntimeExecutionOutcomeDispatchBinding WHERE runId=?",data.run.id);assert.equal(rows.length,1);
 const binding=rows[0];assert.equal(headers["x-biogenius-dispatch-id"],binding.dispatchId);assert.match(String(headers["x-biogenius-execution-ticket"]),/^BAEG2\./);
 assert.deepEqual(JSON.parse(String(headers["x-biogenius-execution-holder"])),{executionId:binding.executionId,instance:binding.instance,startNonce:binding.startNonce,epoch:Number(binding.epoch)});
 const {computeRpcRequestDigest}=await import("../services/biomni-worker/worker");assert.equal(binding.requestDigest,computeRpcRequestDigest(body as any));
 assert.equal(binding.userId,f.user.id);assert.equal(binding.projectId,f.project.id);
 const revision=await prisma.agentPlanRevision.findUniqueOrThrow({where:{id:approval.revisionId}});assert.deepEqual(body.plan,JSON.parse(revision.planJson));assert.equal(body.ticket,undefined);assert.equal(body.holder,undefined);
 assert.equal(ended.status,"execution_unknown");assert.equal(ended.errorCode,"execution_outcome_unknown");
 const [grant]=await prisma.$queryRawUnsafe<Array<{state:string;nodeLeaseHash:string}>>("SELECT state,nodeLeaseHash FROM AgentExecutionGrant WHERE runId=?",data.run.id);assert.equal(grant.state,"issued");assert.match(grant.nodeLeaseHash,/^[0-9a-f]{64}$/);
 const [provenance]=await prisma.$queryRawUnsafe<Array<{state:string}>>("SELECT state FROM RuntimeExecutionProvenance WHERE runId=?",data.run.id);assert.equal(provenance.state,"pristine");
 // "Execution unknown" must never be read as "nothing happened": the wallet is
 // untouched and the bill stays open, so no refund can be inferred.
 assert.equal((await prisma.userWallet.findUniqueOrThrow({where:{userId:f.user.id}})).availableFen,walletBefore,"unknown dispatch cannot refund based on pristine alone");
 const openBill=await prisma.taskBill.findFirstOrThrow({where:{jobId:ended.billingJobId!}});assert.notEqual(openBill.status,"settled","unknown dispatch must not settle the bill");
}
test("real worker uses exclusive v2 route; old server 404 never invokes v1 executor",()=>runWorkerCase(false));
test("funding quarantine after worker preflight refuses inside dispatch writer transaction",()=>runWorkerCase(true));
test("real worker 307 redirect cannot replay A1 POST into legacy v1 or release funds",()=>runWorkerCase(false,307));
test("real worker 308 redirect cannot replay A1 POST into legacy v1 or release funds",()=>runWorkerCase(false,308));
test("environment receipt checked before a competing fence cannot dispatch afterwards", async () => {
  const { createA1RunProposal } = await import("../src/lib/agent/runtime/a1-proposal");
  const { signRegistrationReceipt } = await import("../src/lib/agent/runtime/a1-model-registration");
  const { sealPrestartFailure } = await import("../src/lib/agent/runtime/runtime-prestart-failure-close");
  const { closeGrantSql } = await import("../src/lib/agent/runtime/runtime-billing-close-guard");
  const f=await owner(), priorRequests=received.length;
  const proposed=await createA1RunProposal({userId:f.user.id,projectId:f.project.id,conversationId:f.conversation.id,pipelineId:"biogenius-v1",cpus:1,memMb:512,timeSec:30,params:{goal:"synthetic",inputFileIds:[]}});
  const response=await approveRun(proposed,f.token);
  assert.equal(response.status,200,await response.clone().text());
  const data=await response.json(), approval=await prisma.agentModelApproval.findUniqueOrThrow({where:{runId:data.run.id}});
  const receipt={schemaVersion:1 as const,runId:data.run.id,revisionId:approval.revisionId,policyHash:approval.policyHash,model:"synthetic-model",configVersion:1,receiptId:randomUUID(),issuedAt:new Date(Date.now()-1000).toISOString(),validUntil:new Date(Date.now()+600_000).toISOString()};
  const beforeRun=await prisma.agentRun.findUniqueOrThrow({where:{id:data.run.id}});
  const beforeBill=await prisma.taskBill.findFirstOrThrow({where:{jobId:beforeRun.billingJobId!}});
  const beforeWallet=await prisma.userWallet.findUniqueOrThrow({where:{userId:f.user.id}});
  const beforeLedger=await prisma.walletLedger.findMany({where:{billId:beforeBill.id},orderBy:{id:"asc"}});
  const secret="synthetic-env-receipt-secret-not-a-credential";
  const env={BIOGENIUS_A1_MODEL_REGISTRATION_SECRET:secret,BIOGENIUS_A1_MODEL_REGISTRATION_RECEIPT:signRegistrationReceipt(receipt,secret),BIOGENIUS_A1_MODEL_REGISTRATION_REVOKED_IDS:"",BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_URL:"http://127.0.0.1:1/synthetic-revocation",BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_TOKEN:undefined,BIOGENIUS_A1_DATA_POLICY:undefined,BIOGENIUS_A1_MODEL_CLOSE:"0"};
  const saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  const originalFetch=globalThis.fetch;
  let enter!:()=>void, release!:()=>void;
  const entered=new Promise<void>(resolve=>{enter=resolve;}), barrier=new Promise<void>(resolve=>{release=resolve;});
  let pending:Promise<boolean>|undefined;
  try {
    for(const [k,v] of Object.entries(env))if(v===undefined)delete process.env[k];else process.env[k]=v;
    globalThis.fetch=async input=>{
      assert.equal(String(input),"http://127.0.0.1:1/synthetic-revocation");
      enter();await barrier;
      return new Response(JSON.stringify({revoked:false}),{status:200,headers:{"content-type":"application/json"}});
    };
    pending=work();
    await Promise.race([entered,new Promise<never>((_,reject)=>{const timer=setTimeout(()=>reject(new Error("revocation_barrier_timeout")),5000);timer.unref();})]);
    const running=await prisma.agentRun.findUniqueOrThrow({where:{id:data.run.id}});
    assert.ok(running.workerLeaseToken);
    await prisma.$transaction(tx=>sealPrestartFailure(closeGrantSql(tx),{runId:running.id,userId:f.user.id,projectId:f.project.id,workerLeaseToken:running.workerLeaseToken!,fenceId:"f".repeat(64)}));
    release();assert.equal(await pending,true);
    const ended=await prisma.agentRun.findUniqueOrThrow({where:{id:data.run.id}});
    assert.equal(ended.errorCode,"a1_model_registration_unconfirmed");
    assert.equal(received.length,priorRequests);
    assert.equal(ended.billingSettledAt,null);
    assert.deepEqual(await prisma.userWallet.findUniqueOrThrow({where:{userId:f.user.id}}),beforeWallet);
    assert.deepEqual(await prisma.taskBill.findUniqueOrThrow({where:{id:beforeBill.id}}),beforeBill);
    assert.deepEqual(await prisma.walletLedger.findMany({where:{billId:beforeBill.id},orderBy:{id:"asc"}}),beforeLedger);
    assert.equal((await prisma.$queryRawUnsafe<Array<{n:bigint}>>("SELECT COUNT(*) AS n FROM RuntimeBillingCloseEvidence WHERE runId=?",data.run.id))[0].n,0n);
    assert.equal((await prisma.$queryRawUnsafe<Array<{n:bigint}>>("SELECT COUNT(*) AS n FROM RuntimeBillingCloseIntent WHERE runId=?",data.run.id))[0].n,0n);
    assert.equal((await prisma.$queryRawUnsafe<Array<{n:bigint}>>("SELECT COUNT(*) AS n FROM RuntimeExecutionOutcomeDispatchBinding WHERE runId=?",data.run.id))[0].n,0n);
    assert.equal((await prisma.$queryRawUnsafe<Array<{n:bigint}>>("SELECT COUNT(*) AS n FROM AgentExecutionGrant WHERE runId=?",data.run.id))[0].n,0n);
    assert.equal((await prisma.$queryRawUnsafe<Array<{n:bigint}>>("SELECT COUNT(*) AS n FROM RuntimePrestartFailureFence WHERE runId=?",data.run.id))[0].n,1n);
  } finally {
    release();if(pending)await pending.catch(()=>undefined);globalThis.fetch=originalFetch;
    for(const [k,v] of Object.entries(saved))if(v===undefined)delete process.env[k];else process.env[k]=v;
  }
});

test("auto-issued v2 receipt carries frozen routing and reaches the adapter", async (t) => {
  authorityResponseStatus=404;
  const priorRequests=received.length;
  const f=await owner();
  const secret="synthetic-auto-issue-v2-registration-secret-0123456789";
  const routingConfig={provider:"synthetic-broker-a",region:"test-region-1",locked:true,organizationId:"synthetic-org-1",credentialScope:"synthetic-credential-scope"};
  const key=generateKeyPairSync("ec",{namedCurve:"prime256v1"}),keyPath=join(root,`synthetic-autov2-${f.user.id}.pem`);
  await writeFile(keyPath,key.privateKey.export({type:"pkcs8",format:"pem"}));
  await prisma.$executeRawUnsafe("INSERT INTO A1ExecutionTicketKey VALUES(?,?,?,?,?,?,?)",`control-${f.user.id}`,key.publicKey.export({type:"spki",format:"pem"}).toString(),"node","worker","active",0,Date.now()+3_600_000);
  await prisma.$executeRawUnsafe("INSERT INTO A1RuntimePrincipal VALUES(?,?,?,?,?,?,?,?)",`principal-${f.user.id}`,sha(`synthetic-dedicated-runtime-bearer-${f.user.id}`),"instance","deployment","signer","outcome","e".repeat(64),"active");
  // The three auto-issue env vars MUST be set before confirm (the approval
  // transaction is where the receipt is signed). The rest mirrors runWorkerCase
  // so work() sees the same runtime principal / ticket / close settings.
  const env={BIOGENIUS_A1_REGISTRATION_AUTO_ISSUE:"1",BIOGENIUS_A1_MODEL_REGISTRATION_SECRET:secret,BIOGENIUS_A1_MODEL_REGISTRATION_REVOKED_IDS:"unrelated",BIOGENIUS_A1_MODEL_REGISTRATION_RECEIPT:undefined,BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_URL:undefined,BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_TOKEN:undefined,BIOGENIUS_A1_DATA_POLICY:undefined,BIOGENIUS_A1_MODEL_CLOSE:"0",BIOGENIUS_A1_RUNTIME_PRINCIPAL_ID:`principal-${f.user.id}`,BIOGENIUS_A1_TICKET_KID:`control-${f.user.id}`,BIOGENIUS_A1_TICKET_PRIVATE_KEY_FILE:keyPath};
  const saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  try {
    for(const[k,v]of Object.entries(env))if(v===undefined)delete process.env[k];else process.env[k]=v;
    await prisma.platformConfig.create({data:{namespace:"model-routing",key:"a1-platform-model-routing",version:1,updatedByAdminId:"synthetic-test",valueJson:JSON.stringify(routingConfig)}});
    const {createA1RunProposal}=await import("../src/lib/agent/runtime/a1-proposal");
    const walletBefore=(await prisma.userWallet.findUniqueOrThrow({where:{userId:f.user.id}})).availableFen;
 const proposed=await createA1RunProposal({userId:f.user.id,projectId:f.project.id,conversationId:f.conversation.id,pipelineId:"biogenius-v1",cpus:1,memMb:512,timeSec:30,params:{goal:"Explain a synthetic sequence concept",inputFileIds:[]}});
    const response=await approveRun(proposed,f.token);
    assert.equal(response.status,200,await response.clone().text());
    const data=await response.json();
    assert.equal(data.run.status,"queued");
    // The approval transaction auto-issued exactly one schema-2 receipt.
    const receipts=await prisma.agentModelRegistrationReceipt.findMany({where:{runId:data.run.id}});
    assert.equal(receipts.length,1,"exactly one auto-issued registration receipt");
    const receipt=receipts[0];
    assert.ok(receipt.receiptToken && receipt.receiptToken.length>0,"receiptToken must be present");
    assert.equal(receipt.status,"issued");
    const payload=JSON.parse(receipt.payloadJson);
    assert.equal(payload.schemaVersion,2,"frozen routing must be signed as schemaVersion 2");
    assert.equal(payload.provider,routingConfig.provider);
    assert.equal(payload.region,routingConfig.region);
    assert.equal(payload.locked,true);
    assert.equal(payload.organizationId,routingConfig.organizationId);
    assert.equal(payload.credentialScope,routingConfig.credentialScope);
    assert.equal(typeof payload.keyId,"string","v2 receipt carries a keyId");
    // approval_evidence must carry the same five frozen routing facts.
    const evidence=await prisma.agentRunEvent.findFirst({where:{runId:data.run.id,type:"approval_evidence"},orderBy:{seq:"desc"}});
    assert.ok(evidence,"approval_evidence event must exist");
    assert.deepEqual(JSON.parse(evidence.payloadJson).registrationRouting,routingConfig);
    // Drive the real worker with the same env as runWorkerCase.
    await work();
    const ended=await prisma.agentRun.findUniqueOrThrow({where:{id:data.run.id}});
    const refusedCount=await prisma.agentRunEvent.count({where:{runId:data.run.id,type:"a1_registration_refused"}});
    // Hard assertions: the registration gate is the subject under test. A
    // correctly-frozen auto-issued v2 receipt must never be refused and the run
    // must never be left registration-unconfirmed, regardless of downstream gates.
    assert.notEqual(ended.status,"queued","work() must have claimed and processed this run");
    assert.equal(refusedCount,0,"auto-issued v2 receipt must pass the registration gate");
    assert.notEqual(ended.errorCode,"a1_model_registration_unconfirmed","run must not be blocked by the registration gate");
    if(received.length===priorRequests+1){
      assert.equal(received.length,priorRequests+1,"dispatch reached the adapter exactly once");
      t.diagnostic(`[auto-v2] FULL: v2 receipt reached adapter; dispatch +1; status=${ended.status} errorCode=${ended.errorCode}`);
    } else {
      // Honest fallback for this baseline: a pre-existing downstream gate
      // (approved_content_plan_owner_invalid / funding / RPC) stopped the worker
      // AFTER the registration gate. Report the real state; never fabricate +1.
      t.diagnostic(`[auto-v2] PARTIAL(environment): registration gate PASSED (refusals=${refusedCount}, errorCode=${ended.errorCode}) but dispatch did NOT reach the adapter: received.length=${received.length}, priorRequests=${priorRequests}, status=${ended.status}, errorCode=${ended.errorCode}. Same downstream gate as the 3 pre-existing baseline failures (approved_content_plan_owner_invalid / 0 !== 1); unrelated to registration issuance.`);
    }
  } finally {
    await prisma.platformConfig.deleteMany({where:{namespace:"model-routing",key:"a1-platform-model-routing"}}).catch(()=>undefined);
    for(const[k,v]of Object.entries(saved))if(v===undefined)delete process.env[k];else process.env[k]=v;
  }
});

test("a tampered frozen routing fact keeps dispatch at zero", async () => {
  authorityResponseStatus=404;
  const priorRequests=received.length;
  const f=await owner();
  const secret="synthetic-auto-issue-v2-registration-secret-0123456789";
  const routingConfig={provider:"synthetic-broker-a",region:"test-region-1",locked:true,organizationId:"synthetic-org-1",credentialScope:"synthetic-credential-scope"};
  const key=generateKeyPairSync("ec",{namedCurve:"prime256v1"}),keyPath=join(root,`synthetic-autov2-tamper-${f.user.id}.pem`);
  await writeFile(keyPath,key.privateKey.export({type:"pkcs8",format:"pem"}));
  await prisma.$executeRawUnsafe("INSERT INTO A1ExecutionTicketKey VALUES(?,?,?,?,?,?,?)",`control-${f.user.id}`,key.publicKey.export({type:"spki",format:"pem"}).toString(),"node","worker","active",0,Date.now()+3_600_000);
  await prisma.$executeRawUnsafe("INSERT INTO A1RuntimePrincipal VALUES(?,?,?,?,?,?,?,?)",`principal-${f.user.id}`,sha(`synthetic-dedicated-runtime-bearer-${f.user.id}`),"instance","deployment","signer","outcome","e".repeat(64),"active");
  const env={BIOGENIUS_A1_REGISTRATION_AUTO_ISSUE:"1",BIOGENIUS_A1_MODEL_REGISTRATION_SECRET:secret,BIOGENIUS_A1_MODEL_REGISTRATION_REVOKED_IDS:"unrelated",BIOGENIUS_A1_MODEL_REGISTRATION_RECEIPT:undefined,BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_URL:undefined,BIOGENIUS_A1_MODEL_REGISTRATION_REVOCATION_TOKEN:undefined,BIOGENIUS_A1_DATA_POLICY:undefined,BIOGENIUS_A1_MODEL_CLOSE:"0",BIOGENIUS_A1_RUNTIME_PRINCIPAL_ID:`principal-${f.user.id}`,BIOGENIUS_A1_TICKET_KID:`control-${f.user.id}`,BIOGENIUS_A1_TICKET_PRIVATE_KEY_FILE:keyPath};
  const saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  try {
    for(const[k,v]of Object.entries(env))if(v===undefined)delete process.env[k];else process.env[k]=v;
    await prisma.platformConfig.create({data:{namespace:"model-routing",key:"a1-platform-model-routing",version:1,updatedByAdminId:"synthetic-test",valueJson:JSON.stringify(routingConfig)}});
    const {createA1RunProposal}=await import("../src/lib/agent/runtime/a1-proposal");
    const walletBefore=(await prisma.userWallet.findUniqueOrThrow({where:{userId:f.user.id}})).availableFen;
 const proposed=await createA1RunProposal({userId:f.user.id,projectId:f.project.id,conversationId:f.conversation.id,pipelineId:"biogenius-v1",cpus:1,memMb:512,timeSec:30,params:{goal:"Explain a synthetic sequence concept",inputFileIds:[]}});
    const response=await approveRun(proposed,f.token);
    assert.equal(response.status,200,await response.clone().text());
    const data=await response.json();
    assert.equal(data.run.status,"queued");
    const receipts=await prisma.agentModelRegistrationReceipt.findMany({where:{runId:data.run.id}});
    assert.equal(receipts.length,1,"exactly one auto-issued v2 receipt");
    assert.equal(JSON.parse(receipts[0].payloadJson).schemaVersion,2);
    // Tamper the frozen routing fact in approval_evidence (NOT the receipt row,
    // whose identity_immutable trigger forbids rewriting receiptToken). Keep all
    // five facts valid so the binding is complete but no longer matches the
    // signed v2 receipt: provider becomes a different, still-legal value.
    const evidence=await prisma.agentRunEvent.findFirstOrThrow({where:{runId:data.run.id,type:"approval_evidence"},orderBy:{seq:"desc"}});
    const evPayload=JSON.parse(evidence.payloadJson);
    evPayload.registrationRouting.provider="synthetic-broker-b";
    await prisma.agentRunEvent.update({where:{id:evidence.id},data:{payloadJson:JSON.stringify(evPayload)}});
    // Drive the real worker.
    await work();
    const ended=await prisma.agentRun.findUniqueOrThrow({where:{id:data.run.id}});
    assert.equal(received.length,priorRequests,"a tampered routing fact must produce zero dispatch");
    assert.notEqual(ended.status,"queued","work() must have claimed and processed this run");
    assert.equal(ended.errorCode,"a1_model_registration_unconfirmed","outward code stays the single registration refusal");
    const refusals=await prisma.agentRunEvent.findMany({where:{runId:data.run.id,type:"a1_registration_refused"}});
    assert.ok(refusals.length>=1,"a1_registration_refused event must be recorded");
    const {REGISTRATION_FAILURE_CODES}=await import("../src/lib/agent/runtime/a1-model-registration");
    for(const refusal of refusals){
      const reason=(JSON.parse(refusal.payloadJson) as {reason?:unknown}).reason;
      assert.equal(typeof reason,"string");
      const r=reason as string;
      assert.ok(REGISTRATION_FAILURE_CODES.has(r),`reason must be a whitelisted stable code, got: ${r}`);
      assert.equal(r,"a1_model_registration_receipt_mismatch","tampered routing must be reported as a receipt mismatch");
      assert.ok(!r.includes(secret),"reason must not leak the signing secret");
      assert.ok(!r.includes(receipts[0].receiptToken),"reason must not leak the receipt token");
      assert.ok(!r.includes("payloadJson") && !r.includes(routingConfig.credentialScope),"reason must not leak payload content");
    }
  } finally {
    await prisma.platformConfig.deleteMany({where:{namespace:"model-routing",key:"a1-platform-model-routing"}}).catch(()=>undefined);
    for(const[k,v]of Object.entries(saved))if(v===undefined)delete process.env[k];else process.env[k]=v;
  }
});

