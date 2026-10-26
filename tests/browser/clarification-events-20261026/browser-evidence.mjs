/** Actual Chrome + Next UI; ALL /api responses are in-memory fixtures.
 * No login, database, provider, worker, or production end-to-end claim.
 * Run from an isolated b6b2fbfc worktree with fixture-only Next on loopback.
 */
import {createRequire} from 'node:module';
import {mkdirSync, writeFileSync, readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
const runtime = process.env.BIOGENIUS_PLAYWRIGHT_DIR || 'C:/Users/LC/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const {chromium} = createRequire(join(runtime, 'package.json'))('playwright-core');
const base = process.env.BIOGENIUS_BASE_URL || 'http://127.0.0.1:4398';
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(base).hostname));
const navigationTimeout = Number(process.env.BIOGENIUS_BROWSER_NAV_TIMEOUT || 120000);
const out = process.env.BIOGENIUS_EVIDENCE_DIR || 'E:/ResDomain/outputs/parallel-recommendations-20261026/next-wave/browser';
mkdirSync(out,{recursive:true});
const sha256=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
const evidence = {scriptSha256:sha256(fileURLToPath(import.meta.url)),sourceSha256:sha256(join(process.cwd(),'src/components/workbench/biomni/BiomniWorkbench.tsx')),revision:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(), scope:process.env.BIOGENIUS_BROWSER_SCOPE || 'Actual headless Chrome and production Next UI; every API is an in-memory HTTP fixture; no database/model/real worker', assertions:[], requests:[], pageErrors:[]};
const browser=await chromium.launch({executablePath:process.env.BIOGENIUS_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const card=id=>({kind:'clarification',version:1,id:`card-${id}`,title:`Fixture clarification ${id}`,questions:[{id:'q1',title:'Fixture question',type:'single',required:true,allowCustomAnswer:false,options:[{id:'a',label:'Fixture answer'}]}]});
let status='pending', posts=[], delayed=null, mode='retry', eventMode='resume';
const counts={};
const state=id=>({cardId:`card-${id}`,status, ...(status!=='pending'?{submissionId:'fixture-submission',answers:[{questionId:'q1',optionIds:['a']}]}:{})});
const message=id=>({id:`message-${id}`,role:'assistant',content:`Fixture conversation ${id}`,cards:[card(id)],clarificationState:state(id)});
const tasks=['A','B'].map(id=>({id,conversationId:id,title:`Fixture task ${id}`,status:'running',pipelineId:'fixture',createdAt:'2026-10-26T00:00:00Z'}));
const runs=['resume-run','forbidden-run'].map(id=>({id,status:'running',planId:null}));
const frame=(seq,type,message)=>`id: ${seq}\nevent: ${type}\ndata: ${JSON.stringify({message})}\n\n`;
const context=await browser.newContext({viewport:{width:1400,height:1000}});
// Fail closed for all outbound origins, including browser requests unrelated to API.
await context.route('**/*', async route=>{
 const u=new URL(route.request().url());
 if(u.origin!==new URL(base).origin) return route.abort();
 if(!u.pathname.startsWith('/api/')) return route.continue();
 const req=route.request(); evidence.requests.push({method:req.method(),path:u.pathname,query:u.search});
 const json=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
 if(u.pathname==='/api/auth/me') return json({user:{id:'fixture-user',nickname:'Fixture'}});
 if(u.pathname==='/api/projects') return json({project:{id:'fixture-project',name:'Fixture project',userId:'fixture-user'},files:[],plans:[]});
 if(u.pathname==='/api/conversations') return json({tasks});
 if(u.pathname==='/api/chat' && req.method()==='GET') return json({messages:[message(u.searchParams.get('conversationId'))]});
 if(u.pathname==='/api/chat' && req.method()==='POST') {
   posts.push(req.postDataJSON());
   if(mode==='delayed') {await new Promise(r=>{delayed=r}); return json({code:'clarification_failed',retryable:true},503);}
   if(posts.length===1) return json({code:'clarification_failed',retryable:true},503);
   status='submitted'; return json({answer:'fixture accepted'});
 }
 if(u.pathname==='/api/agent-runs') return json({runs});
 const hit=/^\/api\/agent-runs\/([^/]+)(\/events)?$/.exec(u.pathname);
 if(hit && !hit[2]) return json({run:runs.find(r=>r.id===hit[1]),revisions:[],lastEventSeq:0,artifacts:[]});
 if(hit?.[2]) {
   const id=hit[1], n=(counts[id]??0)+1; counts[id]=n;
   evidence.requests.at(-1).lastEventId=req.headers()['last-event-id']??null;
   if(id==='forbidden-run'&&n>1) return json({error:'forbidden'},403);
   const body=n===1?frame(1,'running',`${id} first`):frame(1,'running','duplicate')+frame(2,'completed','resumed terminal');
   return route.fulfill({status:200,contentType:'text/event-stream',body});
 }
 evidence.unexpectedApi??=[]; evidence.unexpectedApi.push(u.pathname); return json({error:'unconfigured_fixture'},501);
});
const page=await context.newPage();
page.on('pageerror',e=>evidence.pageErrors.push(e.message));
const check=(name,detail={})=>evidence.assertions.push({name,passed:true,...detail});
const shot=name=>page.screenshot({path:join(out,name+'.png'),fullPage:true});
try {
 await page.goto(`${base}/workbench/t/A`,{waitUntil:'networkidle',timeout:navigationTimeout});
 const box=()=>page.locator('[data-clarification-card="card-A"]');
 await box().getByRole('button',{name:'Fixture answer',exact:true}).click();
 await box().getByRole('button',{name:'提交',exact:true}).click();
 await box().getByText('澄清回答处理失败，可重试。',{exact:true}).waitFor();
 assert.equal(await box().getAttribute('data-clarification-status'),'pending');
 assert.equal(await box().getByRole('button',{name:'Fixture answer',exact:true}).getAttribute('aria-pressed'),'true');
 await shot('01-failed-retryable');
 await box().getByRole('button',{name:'提交',exact:true}).click();
 await page.locator('[data-clarification-status="submitted"]').waitFor();
 assert.equal(posts.length,2); assert.deepEqual(posts[0].clarification,posts[1].clarification);
 check('failed submission retry preserves submissionId and answers', {posts:2}); await shot('02-retry-submitted');
 status='processing'; await page.reload({waitUntil:'networkidle'});
 await page.locator('[data-clarification-status="processing"]').waitFor();
 assert.equal(await box().getByRole('button',{name:'Fixture answer',exact:true}).isDisabled(),true);
 assert.equal(await box().getByRole('button',{name:'提交',exact:true}).count(),0);
 check('reload processing keeps choices disabled and prevents resubmit'); await shot('03-processing-reload');
 status='pending'; mode='delayed'; await page.reload({waitUntil:'networkidle'});
 await box().getByRole('button',{name:'Fixture answer',exact:true}).click();
 await box().getByRole('button',{name:'提交',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('[data-clarification-card="card-A"] button')?.disabled);
 await page.getByText('Fixture task B',{exact:true}).click();
 await page.locator('[data-clarification-card="card-B"]').waitFor();
 assert(delayed); delayed(); await page.waitForTimeout(700);
 assert.equal(await page.locator('[data-clarification-card="card-A"]').count(),0);
 assert.equal(await page.getByText('澄清回答处理失败，可重试。',{exact:true}).count(),0);
 check('conversation switch discards late failed submission'); await shot('04-switch-conversation');
 await page.goto(`${base}/workbench/research`,{waitUntil:'networkidle',timeout:navigationTimeout});
 await page.getByRole('button',{name:/resume-run/}).click();
 const timeline=page.getByRole('region',{name:'运行事件时间线',exact:true});
 await timeline.locator('[data-seq="2"]').waitFor({timeout:15000});
 assert.equal(await timeline.locator('[data-seq="1"]').count(),1);
 assert.equal(await timeline.locator('[data-seq="2"]').count(),1);
 const resume=evidence.requests.filter(r=>r.path==='/api/agent-runs/resume-run/events');
 assert.equal(resume.length,2); assert.equal(new URLSearchParams(resume[1].query).get('after'),'1');
 check('bare SSE disconnect resumes cursor and deduplicates terminal batch',{connections:resume.length}); await shot('05-events-resumed');
 await page.getByRole('button',{name:/orbidden-run/}).click();
 await timeline.getByText('forbidden-run first',{exact:true}).waitFor();
 await timeline.getByRole('status').filter({hasText:/已停止/}).waitFor({timeout:15000});
 assert.equal(await timeline.locator('[data-seq]').count(),0);
 const before=counts['forbidden-run']; await page.waitForTimeout(1200); assert.equal(counts['forbidden-run'],before);
 check('403 clears prior events and stops reconnecting'); await shot('06-forbidden-cleared');
 assert.deepEqual(evidence.pageErrors,[]); assert.deepEqual(evidence.unexpectedApi??[],[]);
 evidence.completed=true;
} catch(error) {evidence.completed=false; evidence.failure=String(error.stack??error); await shot('99-failure').catch(()=>{}); process.exitCode=1;}
finally {writeFileSync(join(out,'browser-evidence.json'),JSON.stringify(evidence,null,2)); await browser.close();}
console.log(JSON.stringify({completed:evidence.completed,assertions:evidence.assertions,failure:evidence.failure},null,2));
