import {test} from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {mkdtempSync,rmSync} from 'node:fs';import {join} from 'node:path';import {tmpdir} from 'node:os';import {spawn} from 'node:child_process';import {createServer} from 'node:http';import {fileURLToPath} from 'node:url';
const script=fileURLToPath(new URL('../scripts/payment-recovery-scheduler.mjs',import.meta.url));
test('scheduler selects due cases and authenticates only to loopback',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'payment-scheduler-')),file=join(dir,'db.sqlite'),db=new DatabaseSync(file),requests=[];
 const token='scheduler-test-only-token-1234567890';let server,proxy,proxyHits=0;
 try {
  db.exec("CREATE TABLE PaymentRecoveryCase(id TEXT PRIMARY KEY,state TEXT,nextAttemptAt INTEGER,leaseUntil INTEGER)");db.exec("INSERT INTO PaymentRecoveryCase VALUES('00000000-0000-0000-0000-000000000001','pending',1,NULL),('00000000-0000-0000-0000-000000000002','pending',9999999999999,NULL)");
  server=createServer((req,res)=>{const chunks=[];req.on('data',c=>chunks.push(c));req.on('end',()=>{requests.push({url:req.url,auth:req.headers.authorization,body:JSON.parse(Buffer.concat(chunks))});res.writeHead(200,{'content-type':'application/json'});res.end('{"state":"completed"}')})});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;
  proxy=createServer((req,res)=>{proxyHits++;res.writeHead(502);res.end()});proxy.on('connect',(_req,socket)=>{proxyHits++;socket.destroy()});await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  const proxyUrl=`http://127.0.0.1:${proxy.address().port}`;
  const child=spawn(process.execPath,[script,'--once'],{env:{...process.env,NODE_USE_ENV_PROXY:'1',HTTP_PROXY:proxyUrl,HTTPS_PROXY:proxyUrl,NO_PROXY:'',http_proxy:proxyUrl,https_proxy:proxyUrl,no_proxy:'',PAYMENT_RECOVERY_DB_PATH:file,PAYMENT_RECOVERY_SERVICE_TOKEN:token,PAYMENT_RECOVERY_LOOPBACK_PORT:String(port)},stdio:['ignore','pipe','pipe']});
  let output='',error='';child.stdout.on('data',c=>{output+=c});child.stderr.on('data',c=>{error+=c});const code=await new Promise(resolve=>child.on('exit',resolve));
  assert.equal(code,0,error);assert.equal(proxyHits,0);assert.equal(requests.length,1);assert.equal(requests[0].url,'/api/internal/payments/recover');assert.equal(requests[0].auth,`Bearer ${token}`);assert.equal(requests[0].body.caseId,'00000000-0000-0000-0000-000000000001');assert.match(requests[0].body.operationId,/^[a-f0-9-]{36}$/);assert.equal(output.includes(token),false);assert.equal(JSON.parse(output).processed,1);
 } finally {if(proxy)await new Promise(resolve=>proxy.close(resolve));if(server)await new Promise(resolve=>server.close(resolve));db.close();rmSync(dir,{recursive:true,force:true})}
});
