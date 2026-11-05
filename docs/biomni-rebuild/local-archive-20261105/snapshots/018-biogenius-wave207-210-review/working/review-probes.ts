import { PrismaClient } from '@prisma/client';
import { execFileSync } from 'node:child_process';
import { mkdtempSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {writeOrganizationAuditEvent} from './src/lib/organizations/scoped-audit';
async function main(){
 const dbPath=join(mkdtempSync(join(tmpdir(),'ctrl-wave-')),'probe.db');
 process.env.DATABASE_URL='file:'+dbPath.replaceAll('\\','/');
 execFileSync('python',['-c','import sqlite3,sys; sqlite3.connect(sys.argv[1]).close()',dbPath],{stdio:'pipe'});
 execFileSync(process.execPath,['node_modules/prisma/build/index.js','db','push','--skip-generate'],{stdio:'pipe'});
 execFileSync('python',['-B','scripts/apply-biomni-schema.py',dbPath,'--apply'],{stdio:'pipe'});
 const db=new PrismaClient({datasources:{db:{url:process.env.DATABASE_URL}}});
 const event={organizationId:'o',eventKey:'e',actor:{kind:'user' as const,id:'u',role:'member'},action:'organization.summary.read' as const,resourceType:'organization' as const,resourceId:'o',outcome:'success' as const,requestId:'r',detail:{}};
 const fake={ $queryRaw:db.$queryRaw.bind(db),organizationAuditEvent:{create:async()=>{throw Error('create unavailable')},findUnique:async()=>{throw Error('lookup unavailable')}}};
 let lookupFailure:unknown;
 try{lookupFailure=await writeOrganizationAuditEvent(fake as never,event)}catch(e){lookupFailure={escaped:true,message:(e as Error).message}}
 const invalidEnum=await writeOrganizationAuditEvent(db,{...event,eventKey:'invalid',action:'bogus.action',outcome:'bogus',resourceType:'bogus'} as never);
 const {reserveOrganizationUsage}=await import('./src/lib/organizations/usage');
 await db.organization.create({data:{id:'o',name:'o',slug:'o',ownerUserId:'u'}});
 await db.organizationMember.create({data:{organizationId:'o',userId:'u',role:'owner'}});
 await db.organizationEntitlement.create({data:{organizationId:'o',dailyLimitFen:1000,maxConcurrent:5}});
 const input={organizationId:'o',userId:'u',jobId:'j',estimateFen:100,cpus:1,memMb:512};
 const first=await reserveOrganizationUsage(input,db);
 let changedResources:unknown;
 try{const again=await reserveOrganizationUsage({...input,cpus:999,memMb:999999},db);changedResources={accepted:true,sameReservation:again.id===first.id}}catch(e){changedResources={accepted:false,message:(e as Error).message}}
 const result={lookupFailure,invalidEnum,changedResources,productionCodeModified:false};
 writeFileSync('D:/Bioserver/hermes207-review-20261022/wb-reviews/probe-results.json',JSON.stringify(result,null,2));
 console.log(JSON.stringify(result));
 await db.$disconnect();
 const {prisma}=await import('./src/lib/db');await prisma.$disconnect();
}
main().catch(e=>{console.error(e);process.exitCode=1});
