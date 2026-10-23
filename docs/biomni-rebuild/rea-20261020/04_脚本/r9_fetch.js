const http=require('http'),fs=require('fs');
const RUN='ddfee583-ab36-4c9d-a220-f8d4d9ce8be6';
const SID='sess_fe126540427e';
const PAGE='https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/'+SID;
function get(u){return new Promise((res,rej)=>{http.get(u,r=>{let b='';r.on('data',d=>b+=d);r.on('end',()=>res(JSON.parse(b)));}).on('error',rej);});}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  let tabs=[];
  for(let i=0;i<40;i++){
    try{ tabs=await get('http://127.0.0.1:9333/json/list'); if(tabs.some(t=>t.type==='page')) break; }catch(e){}
    await sleep(1000);
  }
  const t=tabs.find(x=>x.type==='page'&&x.url.includes('phylo.bio'))||tabs.find(x=>x.type==='page');
  if(!t){console.log('NO_TAB');process.exit(1);}
  const ws=new WebSocket(t.webSocketDebuggerUrl);
  let id=0; const pend=new Map();
  const send=(m,p)=>{const i=++id;ws.send(JSON.stringify({id:i,method:m,params:p||{}}));return new Promise(r=>pend.set(i,r));};
  ws.onmessage=e=>{const m=JSON.parse(e.data); if(m.id&&pend.has(m.id)){pend.get(m.id)(m);pend.delete(m.id);}};
  await new Promise(r=>ws.onopen=r);
  await send('Page.enable');
  await send('Page.navigate',{url:PAGE});
  for(let i=0;i<30;i++){ await sleep(1000);
    const c=await send('Runtime.evaluate',{expression:'location.href+"|"+document.cookie.length',returnByValue:true});
    const v=c.result&&c.result.result&&c.result.result.value||'';
    if(v.includes('sess_fe126540427e')) { if(i>=2) break; }
  }
  const expr=`(async()=>{
    const API='https://api.phylo.bio';
    const S='${SID}', R='${RUN}';
    const H={'X-Platform':'web'};
    const out={__ctx:[location.href,document.cookie.length]};
    const paths=[
      '/v2/agent/'+S+'/hpc-pipelines',
      '/v2/agent/'+S+'/hpc-pipelines/'+R+'/info',
      '/v2/agent/'+S+'/hpc-pipelines/'+R+'/tasks',
      '/v2/agent/'+S+'/hpc-pipelines/'+R+'/logs?tail=150'
    ];
    for(const p of paths){
      try{ const r=await fetch(API+p,{credentials:'include',headers:H});
        let b=await r.text(); if(b.length>8000)b=b.slice(0,8000);
        out[p]=[r.status,b];
      }catch(e){ out[p]=['ERR',String(e)]; }
    }
    return JSON.stringify(out);
  })()`;
  const r=await send('Runtime.evaluate',{expression:expr,awaitPromise:true,returnByValue:true});
  let v=(r.result&&r.result.result&&r.result.result.value);
  if(!v) v=JSON.stringify(r.result||r);
  fs.writeFileSync('r9/run_state.json',v);
  let o; try{o=JSON.parse(v);}catch(e){console.log('RAW:',String(v).slice(0,600));process.exit(0);}
  console.log('CTX', JSON.stringify(o.__ctx));
  for(const k of Object.keys(o)){ if(k.startsWith('__'))continue; console.log('\n##### '+k+' -> '+o[k][0]); console.log(String(o[k][1]).slice(0,2600)); }
  ws.close();
})();
