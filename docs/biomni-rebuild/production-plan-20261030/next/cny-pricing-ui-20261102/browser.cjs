const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const net = require('node:net');
const output = 'D:/WorkBuddyCI/bioagent-cny-pricing-evidence-20261102';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function run() {
  const head=execFileSync('git',['rev-parse','HEAD'],{cwd:'D:/WorkBuddyCI/bioagent-cny-pricing-ui-20261102',encoding:'utf8'}).trim();
  if(head!=='d31ee50035045ade730af6c396f15a6c2adfd097')throw Error('unexpected tested revision');
  const port = await new Promise((resolve,reject) => { const server=net.createServer(); server.on('error',reject); server.listen(0,'127.0.0.1',()=>{const port=server.address().port;server.close(()=>resolve(port));}); });
  const profile=path.join(output,`private-browser-${Date.now()}`);
  const chrome=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',[
    '--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-sync','--disable-extensions','--metrics-recording-only',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',`--remote-debugging-port=${port}`,`--user-data-dir=${profile}`,'about:blank',
  ],{windowsHide:true,stdio:'ignore'});
  let ws;
  try {
    let pages=[];
    for(let i=0;i<100;i++){try{pages=await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();if(pages.some(p=>p.type==='page'&&p.url==='about:blank'))break;}catch{}await sleep(100);}
    const page=pages.find(p=>p.type==='page'&&p.url==='about:blank');if(!page)throw Error('no blank page');
    ws=new WebSocket(page.webSocketDebuggerUrl);await new Promise((ok,fail)=>{ws.onopen=ok;ws.onerror=fail});
    let seq=0;const pending=new Map(),blocked=[];
    const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
    ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}
      if(m.method==='Fetch.requestPaused'){let allowed=false;try{const u=new URL(m.params.request.url);allowed=u.hostname==='127.0.0.1'&&u.port==='43327'&&!u.pathname.startsWith('/api/')&&m.params.request.method==='GET';}catch{}if(!allowed)blocked.push({method:m.params.request.method,url:m.params.request.url});void send(allowed?'Fetch.continueRequest':'Fetch.failRequest',allowed?{requestId:m.params.requestId}:{requestId:m.params.requestId,errorReason:'BlockedByClient'});}};
    await send('Page.enable');await send('Runtime.enable');await send('Network.enable');await send('Network.setBypassServiceWorker',{bypass:true});await send('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});
    const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
    const capture=async name=>{const image=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});await fs.writeFile(path.join(output,name),Buffer.from(image.data,'base64'));};
    await send('Page.addScriptToEvaluateOnNewDocument',{source:"if (location.hostname === '127.0.0.1') { const m = document.cookie.match(/(?:^|; )bioagent\\.locale=(zh|en)/); if (m) localStorage.setItem('bioagent.locale', m[1]); }"});
    const results=[];
    async function until(expr,label){for(let i=0;i<300;i++){if(await evaluate(expr))return;await sleep(100)}throw Error('Timed out '+label+'; '+(await evaluate('document.body?.innerText.slice(0,1000)')))}
    for(const locale of ['zh','en']) for(const [label,width,height,mobile] of [['desktop',1280,720,false],['mobile',390,844,true]]) {
      await send('Network.setCookie',{name:'bioagent.locale',value:locale,url:'http://127.0.0.1:43327/'});
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile});
      await send('Page.navigate',{url:'http://127.0.0.1:43327/pricing'});
      await until("document.body?.innerText.includes('bioagent@mail.grokbot.com')",'pricing render');
      const pricing=await evaluate("JSON.stringify({text:document.body.innerText,scroll:document.documentElement.scrollWidth,width:innerWidth,links:Array.from(document.querySelectorAll('a')).map(a=>a.getAttribute('href'))})");
      const p=JSON.parse(pricing);if(p.scroll>width||!p.text.includes('¥100')||!p.text.includes('¥50')||p.links.some(h=>h?.includes('plan=pro')||h?.includes('plan=team'))||!p.text.includes(locale==='en'?'not yet available':'尚未开放'))throw Error('pricing '+JSON.stringify({locale,label,p}));
      await capture('pricing-'+locale+'-'+label+'.png');
      await send('Page.navigate',{url:'http://127.0.0.1:43327/workbench/settings'});
      await until("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.includes('Pro') && b.textContent.includes('¥100'))",'billing render');
      for(let attempt=0;attempt<50;attempt++){ if(await evaluate("!!document.querySelector('[role=dialog]')")) break; await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Pro') && b.textContent.includes('¥100'))?.click()"); await sleep(200); }
      await until("!!document.querySelector('[role=dialog]')",'dialog render');
      const dialog=JSON.parse(await evaluate("JSON.stringify((()=>{const d=document.querySelector('[role=dialog]');const r=d.getBoundingClientRect();return {text:d.innerText,buttons:Array.from(d.querySelectorAll('button')).map(b=>({text:b.innerText,disabled:b.disabled})),left:r.left,right:r.right,scroll:d.scrollWidth,client:d.clientWidth,doc:document.documentElement.scrollWidth}})())"));
      if(!dialog.text.includes('83.34')||!dialog.text.includes('1,000')||!dialog.text.includes(locale==='en'?'not a monthly charge':'并非逐月扣款')||!dialog.buttons.some(b=>b.disabled&&b.text.includes(locale==='en'?'unavailable':'尚未开放'))||dialog.left<0||dialog.right>width||dialog.scroll>dialog.client+1||dialog.doc>width)throw Error('dialog '+JSON.stringify({locale,label,dialog}));
      await capture('dialog-'+locale+'-'+label+'.png');results.push({locale,label,pricingScroll:p.scroll,dialog});
    }
    await fs.writeFile(path.join(output,'results.json'),JSON.stringify({base:'d31ee50035045ade730af6c396f15a6c2adfd097',results,blockedRequests:blocked.length,networkPolicy:'Only local non-API GET requests; external DNS and API requests blocked',result:'passed'},null,2));
    console.log(JSON.stringify({result:'passed',cases:results.length,blockedRequests:blocked.length}));
  } finally {if(ws)ws.close();chrome.kill();}
}
run().catch(e=>{console.error(e);process.exitCode=1});
