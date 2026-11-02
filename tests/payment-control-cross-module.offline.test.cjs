const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {stripTypeScriptTypes}=require('node:module');
const {pathToFileURL}=require('node:url');
// Synthetic NextResponse keeps this fixture independent of a shared Next or
// generated Prisma installation; it does not test the real Next runtime.
class NextResponse extends Response { static json(value,init){return new NextResponse(JSON.stringify(value),{...init,headers:{'content-type':'application/json',...init?.headers}})} }
const next={NextResponse};
const os=require('node:os');
const repoRoot=path.resolve(__dirname,'..');
if(typeof stripTypeScriptTypes!=='function')throw Error('Requires Node >=22.13 with stripTypeScriptTypes and node:sqlite; tested Node 24');
// SQL-seeded control orders only: not creation/admission, checkout, real Prisma or Go.
// Readiness DOES query PaymentOrder. A/B collision is control/control only.
// Failure injection runs in the same process; it does not simulate process death.

test('signed encrypted notice through subject runtime/store/client; synthetic SQLite and Go transport only', {timeout:15000},async()=>{
 const env={NODE_ENV:'test',PAYMENT_SANDBOX:'0',LIVE_PAYMENTS:'1',BIOGENIUS_CONTROL_PROXY:'1',BIOAGENT_CONTROL_PAYMENT_V2:'1',BIOGENIUS_CONTROL_SERVICE_TOKEN:'synthetic-service-only',WECHAT_PAY_PLATFORM_CERT:'',WECHAT_PAY_PLATFORM_SERIAL:'',WECHAT_PAY_SERIAL:'synthetic-serial',WECHAT_PAY_PRIVATE_KEY:'synthetic-unused-private',WECHAT_PAY_APPID:'app1',WECHAT_PAY_MCHID:'merchant1',WECHAT_PAY_APIV3_KEY:'01234567890123456789012345678901'};
 const previous=Object.fromEntries(Object.keys(env).concat(['WECHAT_PAY_PUBLIC_KEY']).map(k=>[k,process.env[k]]));
 const keys=crypto.generateKeyPairSync('rsa',{modulusLength:2048});env.WECHAT_PAY_PUBLIC_KEY=keys.publicKey.export({type:'spki',format:'pem'});Object.assign(process.env,env);
 const tempRoot=fs.realpathSync(os.tmpdir());
 const dir=fs.mkdtempSync(path.join(tempRoot,'biogenius-control-notify-'));
 const ownerPath=fs.realpathSync(dir),ownerStat=fs.lstatSync(dir);
 if(ownerPath!==dir||path.dirname(ownerPath)!==tempRoot||ownerStat.isSymbolicLink()||!ownerStat.isDirectory())throw Error('temporary ownership boundary invalid');
 let db;
 const oldFetch=global.fetch;global.fetch=()=>{throw Error('real network forbidden')};
 try {
 db=new DatabaseSync(path.join(dir,'fixture.db'));
 db.exec("CREATE TABLE PaymentOrder(id TEXT PRIMARY KEY NOT NULL,userId TEXT NOT NULL,channel TEXT NOT NULL,instrument TEXT NOT NULL DEFAULT 'default',amountFen INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending',providerOrderId TEXT NOT NULL DEFAULT '',controlCreditStatus TEXT NOT NULL DEFAULT 'none',controlLedgerId TEXT NOT NULL DEFAULT '',controlCreditKey TEXT NOT NULL DEFAULT '');");
 const ddl=await import(pathToFileURL(path.join(repoRoot,'scripts/control-order-migration.mjs')).href);ddl.migrateControlOrders(db);ddl.assertControlOrderReady(db);
 const state={calls:[],receipts:new Map(),failPaid:false};
 const raw={
  $queryRawUnsafe:async(sql,...args)=>db.prepare(sql).all(...args),
  $executeRawUnsafe:async(sql,...args)=>{const result=db.prepare(sql).run(...args);if(state.failPaid&&sql.includes('"status" = \'paid\''))throw Error('synthetic_driver_failure_after_paid');return Number(result.changes)},
 };
 const prisma=new Proxy({...raw,$transaction:async fn=>{db.exec('BEGIN IMMEDIATE');try{const result=await fn(raw);db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}}},{get(target,key){if(key in target)return target[key];throw Error('unexpected ORM access: '+String(key))}});
 const transport={sessionTokenFromRequest:()=>{throw Error('session helper not expected for callback')},callControl:async(req,url,options)=>{
  assert.ok(['/v2/internal/wallet/payment-credit','/v2/internal/wallet/payment-credit/lookup'].includes(url));assert.equal(req.headers.get('cookie'),null);assert.equal(req.headers.get('authorization'),null);assert.equal(options.headers['x-biogenius-service-token'],'synthetic-service-only');
  const input=JSON.parse(options.body);state.calls.push({url,input});let receipt=state.receipts.get(input.paymentKey);const replayed=!!receipt;
  if(receipt)for(const [k,v] of Object.entries(input))assert.equal(receipt[k],v,'stable remote key '+k);
  if(!receipt&&!url.endsWith('/lookup')){receipt={...input,ledgerId:'ledger-'+input.paymentKey.replaceAll(':','-'),writerEpoch:'epoch1',createdAt:'2026-11-02T01:02:03.123456789Z'};state.receipts.set(input.paymentKey,receipt)}
  const json=url.endsWith('/lookup')?{found:!!receipt,receipt:receipt||null}:{receipt,replayed};return{kind:'http',status:200,contentType:'application/json',text:JSON.stringify(json),json};
 }};
 const cache=new Map();
 function load(file){
  file=path.resolve(file);if(cache.has(file))return cache.get(file);if(file.endsWith('.json'))return JSON.parse(fs.readFileSync(file,'utf8'));
  const exports={};cache.set(file,exports);
  let code=stripTypeScriptTypes(fs.readFileSync(file,'utf8'),{mode:'transform'});const names=[...code.matchAll(/export\s+(?:async\s+)?(?:function|class|const|let|var)\s+(\w+)/g)].map(m=>m[1]);
  code=code.replace(/import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];/g,(_,binding,id)=>{let b=binding.trim();if(b.startsWith('{'))b=b.replace(/\bas\b/g,':');else return `const ${b}=require(${JSON.stringify(id)});`;return `const ${b}=require(${JSON.stringify(id)});`}).replace(/export\s+(?=(?:async\s+)?function|class|const|let|var)/g,'').replace(/import\((["'][^"']+["'])\)/g,'Promise.resolve(require($1))');
  const localRequire=id=>{if(id==='@/lib/payments/live-cutover')return{livePaymentCutoverReady:()=>true}; // synthetic fence; not a release test
  if(id==='@/lib/db')return{prisma};if(id==='@/lib/control/proxy')return transport;if(id==='next/server')return next;if(id==='crypto'||id.startsWith('node:'))return require(id);let f=id.startsWith('@/')?path.join(repoRoot,'src',id.slice(2)):path.resolve(path.dirname(file),id);if(!path.extname(f))f+='.ts';return load(f)};
  vm.runInThisContext('(function(require,exports){'+code+'\nObject.assign(exports,{'+names.join(',')+'});})',{filename:file})(localRequire,exports);return exports;
 }
 const verify=load(path.join(repoRoot,'src/lib/payments/notify.ts')).verifyPaymentNotify;
 const credit=load(path.join(repoRoot,'src/lib/payments/control-subject-runtime.ts')).creditVerifiedControlSubject;
 const {newId}=load(path.join(repoRoot,'src/lib/ids.ts'));
 function seed(uid){const id=newId('cpo'),now=new Date().toISOString();db.prepare('INSERT INTO ControlPaymentOrder(id,protocolVersion,ledgerInstanceId,recipientUserId,recipientSubject,channel,instrument,amountFen,currency,quoteVersion,paymentMode,merchantAppId,merchantId,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,2,'instance1',uid,'control:instance1:'+uid,'wechat','default',2000,'CNY','CNY_TOPUP_V1','live','app1','merchant1',now,now);return id}
 function request(id,txn,tamper=false){const cipher=crypto.createCipheriv('aes-256-gcm',Buffer.from(env.WECHAT_PAY_APIV3_KEY),Buffer.from('012345678901'));cipher.setAAD(Buffer.from('transaction'));const plain=JSON.stringify({out_trade_no:id,transaction_id:txn,trade_state:'SUCCESS',appid:'app1',mchid:'merchant1',amount:{total:2000,currency:'CNY'}});const ciphertext=Buffer.concat([cipher.update(plain),cipher.final(),cipher.getAuthTag()]).toString('base64');const body=JSON.stringify({resource:{ciphertext,nonce:'012345678901',associated_data:'transaction'}}),timestamp=String(Math.floor(Date.now()/1000)),nonce='offlineNonce';const signature=crypto.sign('RSA-SHA256',Buffer.from(`${timestamp}\n${nonce}\n${body}\n`),keys.privateKey).toString('base64');return new Request('http://offline.invalid/api/payments/notify/wechat',{method:'POST',body:tamper?body+' ':body,headers:{'wechatpay-timestamp':timestamp,'wechatpay-nonce':nonce,'wechatpay-signature':signature}})}
 const post=async(id,txn,tamper)=>{const req=request(id,txn,tamper);try{const notice=await verify({channel:'wechat',headers:req.headers,rawBody:await req.text()});await credit(notice);return new Response('',{status:200})}catch(e){if(e?.status===401)return new Response('',{status:401});return Response.json({error:'payment_notify_unavailable'},{status:503})}};const row=id=>db.prepare('SELECT * FROM ControlPaymentOrder WHERE id=?').get(id);
 const a=seed('uidA');assert.equal((await post(a,'txnA',true)).status,401);assert.equal(state.calls.length,0);assert.equal((await post(a,'txnA')).status,200);assert.equal(row(a).status,'paid');assert.equal(state.receipts.size,1);assert.equal(row(a).controlReceiptCreatedAt,'2026-11-02T01:02:03.123456789Z');
 process.env.BIOGENIUS_CONTROL_PROXY='0';process.env.BIOAGENT_CONTROL_PAYMENT_V2='0';process.env.PAYMENT_SANDBOX='1';assert.equal((await post(a,'txnA')).status,200);assert.ok(state.calls.at(-1).url.endsWith('/lookup'));assert.equal(state.receipts.size,1);
 const b=seed('uidB'),calls=state.calls.length;const conflict=await post(b,'txnA');assert.equal(conflict.status,503);assert.deepEqual(await conflict.json(),{error:'payment_notify_unavailable'});assert.equal(state.calls.length,calls);assert.equal(row(b).providerTxnKey,null);assert.equal((await post(b,'txnB')).status,200);assert.equal(state.calls.at(-1).input.recipientUserId,'uidB');
 const c=seed('uidC');state.failPaid=true;const uncertain=await post(c,'txnC');assert.equal(uncertain.status,503);assert.deepEqual(await uncertain.json(),{error:'payment_notify_unavailable'});assert.equal(row(c).status,'pending');assert.equal(row(c).controlWriterEpoch,null);assert.equal(row(c).controlCreditKey,'payment:'+c);const count=state.receipts.size;state.failPaid=false;assert.equal((await post(c,'txnC')).status,200);assert.equal(row(c).status,'paid');assert.equal(state.receipts.size,count);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM PaymentOrder').get().n,0);assert.equal(db.prepare('SELECT COUNT(*) n FROM PaymentProviderClaim').get().n,3);
 }finally{
  global.fetch=oldFetch;
  try {
   if(db)db.close();
   const current=fs.lstatSync(dir);
   if(current.isSymbolicLink()||!current.isDirectory()||fs.realpathSync(dir)!==ownerPath||path.dirname(ownerPath)!==tempRoot||current.dev!==ownerStat.dev||current.ino!==ownerStat.ino)throw Error('cleanup owner mismatch; retaining fixture');
   fs.rmSync(dir,{recursive:true});
  }finally{for(const[k,v]of Object.entries(previous)){if(v===undefined)delete process.env[k];else process.env[k]=v}}
 }
});
