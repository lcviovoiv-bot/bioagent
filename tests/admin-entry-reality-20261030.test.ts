/** Actual handler/SQLite evidence, not browser or production acceptance. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile, symlink, unlink, rm, lstat, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

function child(args: string[], env: NodeJS.ProcessEnv) {
  return new Promise<string>((resolve, reject) => {
    const p = spawn(process.execPath, args, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let timedOut = false;
    p.stdout.on('data', data => output += data); p.stderr.on('data', data => output += data);
    const timer = setTimeout(() => {
      timedOut = true; p.kill(); p.unref(); p.stdout.destroy(); p.stderr.destroy();
      reject(new Error('Child timeout; fixture retained, no cleanup permitted'));
    }, 90000);
    p.on('error', error => { clearTimeout(timer); reject(error); });
    // Windows DLLs are released only when child closes; parent never imports client.
    p.on('close', code => { clearTimeout(timer); if (!timedOut) code === 0 ? resolve(output) : reject(new Error(`child ${code}: ${output}`)); });
  });
}
if (!process.argv.includes('--owned-admin-child')) {
  test('one console GET: 28 sections with private SQLite/client and role matrix', { timeout: 300000 }, async () => {
    const root = await mkdtemp(path.join(await realpath(tmpdir()), 'admin-inventory-'));
    const identity = await lstat(root, { bigint: true });
    let success = false;
    try {
      await symlink(await realpath('node_modules'), path.join(root, 'node_modules'), 'junction');
      const source = await readFile('prisma/schema.prisma', 'utf8');
      const schema = source.replace(/generator client \{[\s\S]*?\}/, 'generator client {\n provider = "prisma-client-js"\n binaryTargets = ["native"]\n output = "./client"\n}');
      await writeFile(path.join(root, 'schema.prisma'), schema, { flag: 'wx' });
      await writeFile(path.join(root, 'fixture.sqlite'), '', { flag: 'wx' });
      const env = { ...process.env, ADMIN_INVENTORY_ROOT: root, DATABASE_URL: `file:${path.join(root, 'fixture.sqlite').replaceAll('\\', '/')}`, BIOGENIUS_TEST_MODE: '1', NODE_ENV: 'test', VERCEL: '', VERCEL_ENV: '', SESSION_SECRET: 'synthetic-admin-inventory-secret', PRISMA_GENERATE_SKIP_AUTOINSTALL: '1', PRISMA_SKIP_POSTINSTALL_GENERATE: '1' };
      const cli = path.resolve('node_modules/prisma/build/index.js');
      await child([cli, 'format', '--schema', path.join(root, 'schema.prisma')], env);
      await child([cli, 'generate', '--schema', path.join(root, 'schema.prisma')], env);
      await child([cli, 'db', 'push', '--skip-generate', '--schema', path.join(root, 'schema.prisma')], env);
      console.log(await child(['--import', 'tsx', path.resolve('tests/admin-entry-reality-20261030.test.ts'), '--owned-admin-child'], env));
      success = true;
    } finally {
      if (success) {
        const current = await lstat(root, { bigint: true });
        assert.equal(current.ino, identity.ino); assert.equal(current.dev, identity.dev);
        assert.equal(current.isSymbolicLink(), false); assert.equal(await realpath(root), root);
        await unlink(path.join(root, 'node_modules')); await rm(root, { recursive: true });
      } else console.error('Retained synthetic fixture:', root);
    }
  });
} else main().catch(error => { console.error(error); process.exitCode = 1; });

async function main() {
  const root = process.env.ADMIN_INVENTORY_ROOT!;
  assert.equal(path.dirname(root), await realpath(tmpdir()));
  assert(path.basename(root).startsWith('admin-inventory-'));
  assert.equal(await realpath(root), root);
  assert.equal((await lstat(root)).isSymbolicLink(), false);
  const dbPath = path.join(root, 'fixture.sqlite');
  assert.equal((await lstat(dbPath)).isSymbolicLink(), false);
  assert.equal(process.env.DATABASE_URL, `file:${dbPath.replaceAll('\\', '/')}`);
  const require = createRequire(import.meta.url);
  const normalized=(value:string)=>value.replaceAll('\r\n','\n').trim();
  assert.equal(normalized(await readFile(path.join(root,'client/schema.prisma'),'utf8')), normalized(await readFile(path.join(root,'schema.prisma'),'utf8')));
  const { PrismaClient } = require(path.join(root, 'client'));
  const db = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  const peer = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  (globalThis as any).prisma = db;
  try {
    const databases = await db.$queryRawUnsafe('PRAGMA database_list');
    assert.equal(databases.length, 1); assert.equal(path.resolve(databases[0].file), dbPath);
    const { GET } = await import('../src/app/api/ops/biomni/console/route');
    let requests = 0;
    const call = async (req: Request) => { requests++; const response=await GET(req); assert.equal(response.headers.get('cache-control'),'private, no-store'); return response; };
    const { BIOAGENT_ADMIN_CATALOG } = await import('../src/lib/ops/biomni/catalog');
    const { hashSessionToken } = await import('../src/lib/auth');
    for (const [id, role, revoked] of [['super','super',false],['ordinary','admin',false],['revoked','super',true]] as const) {
      await db.adminUser.create({ data: { id, username: id, role, passwordHash: 'PRIVATE_PASSWORD_MARKER' } });
      await db.adminSession.create({ data: { adminUserId: id, tokenHash: hashSessionToken(id + '-token'), expiresAt: new Date(Date.now()+3600000), revokedAt: revoked ? new Date() : null } });
    }
    const user = await db.user.create({ data: { id:'synthetic-user', nickname:'Synthetic research user', orgName:'Synthetic Lab', phone:'13900000001', passwordHash:'PRIVATE_PASSWORD_MARKER', department:'PRIVATE_DEPARTMENT_MARKER' } });
    const project = await db.project.create({ data: { userId:user.id, name:'Synthetic project' } });
    const conversation=await db.conversation.create({data:{userId:user.id}});
    await db.message.create({data:{conversationId:conversation.id,role:'user',content:'PRIVATE_MESSAGE_MARKER'}});
    await db.notificationDelivery.create({data:{recipientUserId:user.id,eventKey:'synthetic-event',title:'Synthetic notice',body:'PRIVATE_NOTIFICATION_MARKER'}});
    await db.notificationTemplate.create({data:{key:'synthetic-template',title:'Synthetic template',body:'PRIVATE_TEMPLATE_MARKER'}});
    const job = await db.job.create({ data:{userId:user.id, projectId:project.id, pipelineId:'synthetic-analysis',status:'queued',cpus:1,memMb:512,timeSec:60,workerLeaseToken:'PRIVATE_LEASE_MARKER',logTail:'PRIVATE_LOG_MARKER'} });
    await db.agentToolInvocation.create({data:{runId:'synthetic-run',callId:'call-1',toolName:'test.synthetic',status:'completed',argsDigest:'digest',resultJson:'PRIVATE_TOOL_RESULT_MARKER'}});
    await db.agentArtifact.create({data:{runId:'synthetic-run',ownerUserId:user.id,projectId:project.id,name:'PRIVATE_ARTIFACT_MARKER',uri:'private://artifact',mediaType:'application/pdf',sizeBytes:500n,sha256:'a'.repeat(64)}});
    await db.walletLedger.create({data:{userId:user.id,kind:'test-credit',amountFen:500,availableAfterFen:500,frozenAfterFen:0,note:'PRIVATE_LEDGER_MARKER'}});
    await db.taskBill.create({data:{userId:user.id,jobId:job.id,estimateFen:500,frozenFen:500,actualFen:500,status:'settled'}});
    const org = await db.organization.create({data:{name:'Synthetic Lab',slug:'synthetic-lab',ownerUserId:user.id}});
    await db.organizationEntitlement.create({data:{organizationId:org.id,dailyLimitFen:null,maxConcurrent:1,maxCpuCores:1,maxMemoryMb:512,timezone:'UTC'}});
    await db.platformConfigChange.create({data:{namespace:'flags',key:'synthetic-config',version:1,beforeJson:'{}',afterJson:'{"secret":"PRIVATE_CONFIG_MARKER"}',adminUserId:'super',reason:'PRIVATE_REASON_MARKER',requestId:'synthetic-request'}});
    await db.agentModelApproval.create({data:{runId:'synthetic-model-run',revisionId:'synthetic-model-revision',revision:1,userId:user.id,projectId:project.id,inputHash:'input-hash',configVersion:1,configHash:'config-hash',policyJson:'{}',policyHash:'policy-hash'}});
    await db.agentModelRegistrationReceipt.create({data:{receiptId:'synthetic-model-receipt',runId:'synthetic-model-run',revisionId:'synthetic-model-revision',policyHash:'policy-hash',model:'synthetic-model',configVersion:1,receiptToken:'PRIVATE_RECEIPT_TOKEN',payloadJson:'PRIVATE_RECEIPT_PAYLOAD',issuedAt:new Date(),validUntil:new Date(Date.now()+60_000),status:'issued'}});
    const unsupported = new Set(['compactions','invitations','shared-drives','apps','coupons','prompt-debug','evaluations','enterprise-signal','bms-signal']);
    const request = (section:string, token?:string, extra='') => new Request(`http://isolated.test/api/ops/biomni/console?section=${encodeURIComponent(section)}&take=1&skip=0&days=2${extra}`, {headers:token ? {cookie:`zs_ops=${token}-token`} : {}});
    const results = [];
    const errors: {section:string;role:string;status:number;cacheControl:string|null}[]=[];
    for (const entry of BIOAGENT_ADMIN_CATALOG) {
      const roles: Record<string,number> = {};
      for (const [role, expected] of [['anonymous',401],['ordinary',403],['revoked',401]] as const) {
        const response = await call(request(entry.id,role==='anonymous'?undefined:role));
        roles[role] = response.status; assert.equal(response.status,expected,`${entry.id}/${role}`);
        errors.push({section:entry.id,role,status:response.status,cacheControl:response.headers.get('cache-control')});
      }
      const before = await db.opsAudit.count();
      const response = await call(request(entry.id,'super'));
      assert.equal(response.status,200,entry.id); assert.equal(response.headers.get('cache-control'),'private, no-store');
      const body = await response.json(); assert.equal(body.section,entry.id); assert(body.rows.length<=1);
      assert.equal(await db.opsAudit.count(),before+1);
      if (unsupported.has(entry.id)) { assert.equal(body.availability,'unavailable'); assert.deepEqual(body.rows,[]); assert.deepEqual(body.metrics,[]); assert.equal(body.total,0); }
      else assert.notEqual(body.availability,'unavailable');
      if (['users','queue','tool-calls','reports','enterprise-orgs','organization-plans','credits','billing-usage','changelogs','model-routing','query-analytics','notifications','llm-metrics'].includes(entry.id)) assert.equal(body.total,1,entry.id);
      if(entry.id==='users') assert.equal(body.rows[0].id,user.id);
      if(entry.id==='queue') assert.equal(body.rows[0].id,job.id);
      if(entry.id==='tool-calls') assert.equal(body.rows[0].toolName,'test.synthetic');
      if(entry.id==='reports') assert.equal(body.rows[0].sizeBytes,'500');
      if(entry.id==='credits') assert.equal(body.rows[0].amountFen,500);
      if(entry.id==='billing-usage') assert.equal(body.rows[0].actualFen,500);
      if(entry.id==='query-analytics') {assert.equal(body.rows[0].kind,'user');assert.equal(body.rows[0].count,1);}
      if(entry.id==='notifications') {assert.equal(body.rows[0].title,'Synthetic notice');assert.equal(body.rows[0].status,'recorded');}
      if(entry.id==='llm-metrics') {assert.equal(body.rows[0].model,'synthetic-model');assert.equal(body.metrics.find((m:any)=>m.label==='已批准运行').value,1);assert(body.notice.includes('不代表模型已实际调用'));}
      if(entry.id==='organization-plans') { assert.equal(body.rows[0].dailyLimitFen,null); assert.equal(body.rows[0].organization,'Synthetic Lab'); }
      if(['dashboard','dashboard/legacy','insights'].includes(entry.id)) { assert.equal(body.metrics.find((m:any)=>m.label==='累计任务').value,1); assert.equal(body.metrics.find((m:any)=>m.format==='money').value,500); assert.equal(body.series.reduce((sum:number,r:any)=>sum+r.value,0),1); }
      assert.equal(JSON.stringify(body).includes('PRIVATE_'),false,entry.id);
      results.push({id:entry.id,roles:{...roles,super:200},availability:body.availability,total:body.total,rowCount:body.rows.length,source:body.source,window:body.window,readAudit:true,noStore:true});
    }
    assert.equal(results.length,28); assert.equal(await db.opsAudit.count(),28);
    const oversized=await call(request('users','super','&q='+encodeURIComponent('x'.repeat(121)))); assert.equal(oversized.status,400);
    errors.push({section:'users',role:'oversized-query',status:400,cacheControl:oversized.headers.get('cache-control')});
    for(const section of ['users','queue','tool-calls','credits','billing-usage','organization-plans']) {
      const scoped=await call(request(section,'super','&q=nonexistent-synthetic-scope'));
      assert.equal(scoped.status,200);assert.equal((await scoped.json()).total,0,section);
    }
    const notificationSearch=await call(request('notifications','super','&q=nonexistent-synthetic-scope'));
    assert.equal(notificationSearch.status,200);const notificationBody=await notificationSearch.json();assert.equal(notificationBody.total,0);
    assert.equal(notificationBody.metrics.find((m:any)=>m.label==='未读').value,1);
    assert.equal(notificationBody.metrics.find((m:any)=>m.label==='模板').value,1);
    assert(!notificationBody.notice.includes('忽略该搜索条件'));
    assert(notificationBody.notice.includes('全量统计'));
    for(const q of ['Synthetic notice','synthetic-event',user.id]) {
      const positive=await call(request('notifications','super','&q='+encodeURIComponent(q)));
      assert.equal((await positive.json()).total,1);
    }
    const unsupportedStatus=await call(request('notifications','super','&status=not-supported'));
    const unsupportedBody=await unsupportedStatus.json();assert.equal(unsupportedBody.total,1);assert(unsupportedBody.notice.includes('不支持状态筛选'));
    const unsupportedSearch=await call(request('query-analytics','super','&q=ignored'));
    assert((await unsupportedSearch.json()).notice.includes('不支持文本搜索'));
    for(const [section,extra] of [['invalid-section',''],['users','&take=0'],['users','&skip=100001'],['users','&days=32'],['users','&status='+encodeURIComponent('x'.repeat(41))],['users','&q=%00']]) {
      // Replace duplicate paging keys to actually exercise the invalid value.
      const invalid=request(section,'super',extra);const url=new URL(invalid.url);
      for(const [k,v] of new URLSearchParams(extra)) url.searchParams.set(k,v);
      const response=await call(new Request(url,{headers:invalid.headers}));assert.equal(response.status,400);
      errors.push({section,role:'invalid-query',status:400,cacheControl:response.headers.get('cache-control')});
    }
    for(const table of ['AdminSession','Job']) {
      const count=await db.opsAudit.count();
      await peer.$executeRawUnsafe(`ALTER TABLE ${table} RENAME TO inventory_unavailable`);
      try {
        const unavailable=await call(request(table==='Job'?'queue':'users','super'));assert.equal(unavailable.status,503);
        assert.deepEqual(await unavailable.json(),{error:'admin_console_unavailable'});assert.equal(await db.opsAudit.count(),count);
        errors.push({section:table==='Job'?'queue':'users',role:table==='Job'?'data-failure':'auth-failure',status:503,cacheControl:unavailable.headers.get('cache-control')});
      } finally { await peer.$executeRawUnsafe(`ALTER TABLE inventory_unavailable RENAME TO ${table}`); }
      assert.equal((await call(request(table==='Job'?'queue':'users','super'))).status,200);
    }
    // Independent connection installs a persistent trigger visible to the API connection.
    const auditCount=await db.opsAudit.count();
    await peer.$executeRawUnsafe("CREATE TRIGGER inventory_audit_fail BEFORE INSERT ON OpsAudit BEGIN SELECT RAISE(ABORT,'synthetic_audit_failure'); END");
    try {
      const failedAudit = await call(request('users','super')); assert.equal(failedAudit.status,503);
      errors.push({section:'users',role:'audit-failure',status:503,cacheControl:failedAudit.headers.get('cache-control')});
      assert.deepEqual(await failedAudit.json(),{error:'admin_console_unavailable'});
      assert.equal(await db.opsAudit.count(),auditCount);
    } finally { await peer.$executeRawUnsafe('DROP TRIGGER inventory_audit_fail'); }
    assert.equal((await call(request('users','super'))).status,200);assert.equal(await db.opsAudit.count(),auditCount+1);
    console.log('INVENTORY_RESULT '+JSON.stringify({kind:'one console GET, synthetic SQLite direct handler',engine:await db.$queryRawUnsafe('SELECT sqlite_version() AS version'),sections:results,errorResponses:errors,requests,unauthorizedChecks:84,authorizedSectionChecks:28,auditFailureAndRecoveryCheck:true,scopeChecks:7,notificationSearchNotice:notificationBody.notice,oversizedQueryCheck:true,generatedSchemaMatchesFixture:true,productionVerified:false,browserVerified:false}));
  } finally { await Promise.all([db.$disconnect(),peer.$disconnect()]); }
}
