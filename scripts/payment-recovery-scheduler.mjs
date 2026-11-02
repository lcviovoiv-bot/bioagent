// Scheduler entrypoint: one bounded pass, loopback only. Run under a dedicated
// service identity with protected configuration; it does not install a schedule.
import { DatabaseSync } from 'node:sqlite';
import { lstatSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
const path=process.env.PAYMENT_RECOVERY_DB_PATH,token=process.env.PAYMENT_RECOVERY_SERVICE_TOKEN,port=process.env.PAYMENT_RECOVERY_LOOPBACK_PORT;
if (process.argv.length!==3 || process.argv[2]!=='--once' || !path || !isAbsolute(path) || !lstatSync(path).isFile() || !token || token.length<32 || token.length>512 || token!==token.trim() || !port || !/^[1-9]\d{0,4}$/.test(port) || Number(port)>65535) {
 console.error('payment_recovery_scheduler_configuration_invalid');process.exitCode=2;
} else {
 let db;
 try {
  db=new DatabaseSync(path,{readOnly:true});const now=Date.now();
  const cases=db.prepare("SELECT id FROM PaymentRecoveryCase WHERE (state='pending' AND nextAttemptAt<=?) OR (state='leased' AND leaseUntil<=?) ORDER BY nextAttemptAt,id LIMIT 20").all(now,now);
  let failed=0;
  for(const row of cases) {
   try {
    const status=await new Promise((resolve,reject)=>{
     // Never use the global agent, which can inherit HTTP_PROXY and expose the
     // bearer token even for a literal loopback address.
     const req=request({host:'127.0.0.1',port:Number(port),path:'/api/internal/payments/recover',method:'POST',agent:false,headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},timeout:10000},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));res.on('error',reject)});
     req.on('timeout',()=>req.destroy(Error('timeout')));req.on('error',reject);
     req.end(JSON.stringify({caseId:row.id,operationId:randomUUID()}));
    });
    if(typeof status!=='number' || status<200 || status>=300) failed++;
   } catch { failed++; }
  }
  const manual=Number(db.prepare("SELECT count(*) n FROM PaymentRecoveryCase WHERE state IN ('dead_letter','conflict')").get().n);
  console.log(JSON.stringify({processed:cases.length,failed,manualCases:manual}));
  if(failed || manual) process.exitCode=1;
 } catch {console.error('payment_recovery_scheduler_unavailable');process.exitCode=1;}
 finally {db?.close();}
}
