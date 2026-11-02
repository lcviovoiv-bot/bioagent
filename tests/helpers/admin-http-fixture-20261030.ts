/** Private fixture and bounded processes; no production client loaded here. */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile, symlink, lstat, realpath, unlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'node:net';

export type Fixture = { root: string; nonce: string; rootIno: string; dbIno: string };
const closedChildren=new WeakSet<ChildProcess>();
export function environment(fixture: Fixture): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of ['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','TMPDIR','HOME','LD_LIBRARY_PATH','LANG','LC_ALL','USERPROFILE','APPDATA','LOCALAPPDATA','ProgramFiles','ProgramFiles(x86)','COMSPEC','PATHEXT']) if(process.env[name]) env[name]=process.env[name];
  return { ...env, NODE_ENV:'development', NEXT_TELEMETRY_DISABLED:'1', BIOGENIUS_TEST_MODE:'1',
    DATABASE_URL:`file:${path.join(fixture.root,'owned.sqlite').replaceAll('\\','/')}`, SESSION_SECRET:'synthetic-http-fixture-secret',
    ADMIN_HTTP_ROOT:fixture.root, ADMIN_HTTP_NONCE:fixture.nonce, PRISMA_GENERATE_SKIP_AUTOINSTALL:'1',PRISMA_SKIP_POSTINSTALL_GENERATE:'1' };
}

export async function stop(child: ChildProcess): Promise<boolean> {
  if(closedChildren.has(child)) return true;
  const closed=new Promise<boolean>(resolve=>child.once('close',()=>resolve(true)));
  if(child.exitCode!==null || child.signalCode!==null) {
    // The OS process already exited: await pipe close without targeting a PID
    // that could now belong to another process.
  } else if(process.platform==='win32' && child.pid) {
    const killer=spawn('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
    const timer=setTimeout(()=>{killer.kill();killer.unref();child.kill();},3000);
    killer.on('error',()=>{clearTimeout(timer);child.kill();});
    killer.on('close',code=>{clearTimeout(timer);if(code!==0)child.kill();});
  } else if(child.pid) {
    // Unix children have their own process group; stop Next workers as well as
    // the CLI parent. Pipe close is observed before permitting fixture removal.
    try{process.kill(-child.pid,'SIGTERM');}catch{child.kill('SIGTERM');}
    const force=setTimeout(()=>{if(!closedChildren.has(child)&&child.pid){try{process.kill(-child.pid,'SIGKILL');}catch{child.kill('SIGKILL');}}},3000);
    child.once('close',()=>clearTimeout(force));
  }
  const result=await Promise.race([closed,new Promise<boolean>(resolve=>setTimeout(()=>resolve(false),8000))]);
  if(!result){child.unref();child.stdout?.destroy();child.stderr?.destroy();}
  return result;
}

export async function runNode(args:string[],env:NodeJS.ProcessEnv,timeout=90000,signal?:AbortSignal):Promise<string> {
  signal?.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,args,{env,cwd:process.cwd(),windowsHide:true,detached:process.platform!=='win32',stdio:['ignore','pipe','pipe']});
    child.once('close',()=>closedChildren.add(child));
    let output='';let expired=false;
    const abort=()=>{if(expired)return;expired=true;clearTimeout(timer);void stop(child).then(closed=>reject(new Error(`child aborted close=${closed}; retain fixture`)));};
    signal?.addEventListener('abort',abort,{once:true});
    child.stdout.on('data',data=>output+=data);child.stderr.on('data',data=>output+=data);
    const timer=setTimeout(()=>{expired=true;void stop(child).then(closed=>reject(new Error(`child timeout close=${closed}; retain fixture`)));},timeout);
    child.on('error',error=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);reject(error);});
    child.on('close',code=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);if(!expired)code===0?resolve(output):reject(new Error(`child exit ${code}: ${output}`));});
    if(signal?.aborted)abort();
  });
}

export async function verifyFixture(f:Fixture) {
  if(path.dirname(f.root)!==await realpath(tmpdir()) || !path.basename(f.root).startsWith('admin-http-') || await realpath(f.root)!==f.root)throw new Error('not an owned temporary root');
  const marker=JSON.parse(await readFile(path.join(f.root,'owner.json'),'utf8')) as Fixture;
  const dir=await lstat(f.root,{bigint:true}),file=await lstat(path.join(f.root,'owned.sqlite'),{bigint:true});
  if(marker.nonce!==f.nonce || marker.root!==f.root || dir.isSymbolicLink() || file.isSymbolicLink() || String(dir.ino)!==f.rootIno || String(file.ino)!==f.dbIno)throw new Error('fixture identity rejected');
}

export async function prepareFixture(signal?:AbortSignal):Promise<Fixture> {
  signal?.throwIfAborted();
  const root=await mkdtemp(path.join(await realpath(tmpdir()),'admin-http-'));
  await writeFile(path.join(root,'owned.sqlite'),'',{flag:'wx'});
  const f:Fixture={root,nonce:randomUUID(),rootIno:String((await lstat(root,{bigint:true})).ino),dbIno:String((await lstat(path.join(root,'owned.sqlite'),{bigint:true})).ino)};
  await writeFile(path.join(root,'owner.json'),JSON.stringify(f),{flag:'wx'});
  await symlink(await realpath('node_modules'),path.join(root,'node_modules'),'junction');
  const schema=(await readFile('prisma/schema.prisma','utf8')).replace(/generator client \{[\s\S]*?\}/,'generator client {\n provider = "prisma-client-js"\n binaryTargets = ["native"]\n output = "./client"\n}');
  await writeFile(path.join(root,'schema.prisma'),schema);
  const env=environment(f),cli=path.resolve('node_modules/prisma/build/index.js');
  try {
    for(const args of [['format'],['generate'],['db','push','--skip-generate']])await runNode([cli,...args,'--schema',path.join(root,'schema.prisma')],env,90000,signal);
    const guard=`const fs=require('node:fs'),path=require('node:path');
const root=${JSON.stringify(root)},nonce=${JSON.stringify(f.nonce)},dbPath=path.join(root,'owned.sqlite');
if(process.env.ADMIN_HTTP_ROOT!==root||process.env.ADMIN_HTTP_NONCE!==nonce||process.env.DATABASE_URL!=='file:'+dbPath.replaceAll('\\\\','/'))throw Error('private DB environment mismatch');
const marker=JSON.parse(fs.readFileSync(path.join(root,'owner.json'),'utf8'));
if(marker.nonce!==nonce||fs.realpathSync(root)!==root||fs.lstatSync(root).isSymbolicLink()||fs.lstatSync(dbPath).isSymbolicLink()||String(fs.lstatSync(root,{bigint:true}).ino)!==marker.rootIno||String(fs.lstatSync(dbPath,{bigint:true}).ino)!==marker.dbIno)throw Error('private DB identity mismatch');
const {PrismaClient}=require(path.join(root,'client'));`;
    await writeFile(path.join(root,'preload.cjs'),guard+`\nglobalThis.prisma=new PrismaClient({datasources:{db:{url:process.env.DATABASE_URL}}});\n`);
    await writeFile(path.join(root,'action.cjs'),guard+`
const crypto=require('node:crypto'),db=new PrismaClient({datasources:{db:{url:process.env.DATABASE_URL}}});
async function main(){
 const list=await db.$queryRawUnsafe('PRAGMA database_list');if(list.length!==1||path.resolve(list[0].file)!==dbPath)throw Error('wrong DB');
 const action=process.argv[2];
 if(action==='seed'){
  for(const [id,role,revoked] of [['super','super',false],['ordinary','admin',false],['revoked','super',true]]){
   await db.adminUser.create({data:{id,username:id,role,passwordHash:'synthetic-no-login'}});
   await db.adminSession.create({data:{adminUserId:id,tokenHash:crypto.createHash('sha256').update(nonce+'-'+id).digest('hex'),expiresAt:new Date(Date.now()+3600000),revokedAt:revoked?new Date():null}});
  }
  await db.user.create({data:{id:nonce,nickname:'HTTP fixture '+nonce,orgName:'Synthetic lab',phone:'13900000001',passwordHash:'PRIVATE_PASSWORD_MARKER'}});
  console.log(JSON.stringify({seeded:true,privateDatabaseVerified:true}));
 }else if(action==='revoke'){
  await db.adminSession.updateMany({where:{adminUserId:'super'},data:{revokedAt:new Date()}});console.log(JSON.stringify({revoked:true}));
 }else if(action==='restore'){
  await db.adminSession.updateMany({where:{adminUserId:'super'},data:{revokedAt:null}});console.log(JSON.stringify({restored:true}));
 }else if(action==='audit-fail'){
  await db.$executeRawUnsafe("CREATE TRIGGER admin_http_audit_fail BEFORE INSERT ON OpsAudit BEGIN SELECT RAISE(ABORT,'synthetic_http_audit_failure'); END");console.log(JSON.stringify({installed:true}));
 }else if(action==='audit-restore'){
  await db.$executeRawUnsafe('DROP TRIGGER admin_http_audit_fail');console.log(JSON.stringify({removed:true}));
 }else if(action==='inspect'){
  console.log(JSON.stringify({auditCount:await db.opsAudit.count(),users:await db.user.count(),engine:await db.$queryRawUnsafe('SELECT sqlite_version() AS version'),privateDatabaseVerified:true}));
 }else throw Error('unsupported fixture action');
}
main().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>db.$disconnect());`);
    await runNode([path.join(root,'action.cjs'),'seed'],env,90000,signal);
    return f;
  } catch(error){console.error('Retained failed fixture:',root);throw error;}
}

export async function action(f:Fixture,name:string,signal?:AbortSignal){signal?.throwIfAborted();await verifyFixture(f);return JSON.parse((await runNode([path.join(f.root,'action.cjs'),name],environment(f),90000,signal)).trim()) as Record<string,unknown>;}

export async function startNext(f:Fixture,signal?:AbortSignal) {
  signal?.throwIfAborted();
  await verifyFixture(f);
  for(const name of ['.env','.env.local','.env.development','.env.development.local']){try{await lstat(name);throw new Error(`unexpected local environment file ${name}`);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}}
  const reservation=createServer();await new Promise<void>(resolve=>reservation.listen(0,'127.0.0.1',resolve));
  const address=reservation.address();if(!address||typeof address==='string')throw Error('no private port');const port=address.port;
  await new Promise<void>((resolve,reject)=>reservation.close(error=>error?reject(error):resolve()));
  signal?.throwIfAborted();
  const env={...environment(f),NODE_OPTIONS:`--require "${path.join(f.root,'preload.cjs').replaceAll('\\','/')}"`};
  const child=spawn(process.execPath,[path.resolve('node_modules/next/dist/bin/next'),'dev','--webpack','--hostname','127.0.0.1','--port',String(port)],{cwd:process.cwd(),env,windowsHide:true,detached:process.platform!=='win32',stdio:['ignore','pipe','pipe']});
  child.once('close',()=>closedChildren.add(child));
  let log='';child.stdout.on('data',data=>{log+=data;});child.stderr.on('data',data=>{log+=data;});
  child.on('error',error=>{log+='\n'+String(error);});
  return {child,base:`http://127.0.0.1:${port}`,log:()=>log};
}

export async function cleanup(f:Fixture){await verifyFixture(f);await unlink(path.join(f.root,'node_modules'));await rm(f.root,{recursive:true});}

if(process.argv.includes('--prepare-only')){
  if(process.env.BIOGENIUS_RUN_ADMIN_HTTP!=='1'){console.error('Explicit BIOGENIUS_RUN_ADMIN_HTTP=1 required');process.exitCode=1;}
  else prepareFixture(AbortSignal.timeout(360000)).then(f=>console.log('PREPARED_FIXTURE '+JSON.stringify(f))).catch(error=>{console.error(error);process.exitCode=1;});
}
