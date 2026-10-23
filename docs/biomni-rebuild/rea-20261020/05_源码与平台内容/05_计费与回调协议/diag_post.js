// r17/diag_post.js — 最小诊断：单次 POST user_message，打印原始 evaluate 返回值
'use strict';
const PORT = '9333';
const API = 'https://api.phylo.bio';
const SID = 'sess_210c5928a7d0';

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const target = list.find((x) => x.type === 'page' && x.url.includes('biomni.phylo.bio'));
  console.log('target found:', !!target, target && target.url.slice(0, 60));
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let id = 0;
  const waiters = new Map();
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  function send(method, params) {
    const i = ++id;
    ws.send(JSON.stringify({ id: i, method, params: params || {} }));
    return new Promise((r) => waiters.set(i, r));
  }
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id) { const cb = waiters.get(m.id); if (cb) { waiters.delete(m.id); cb(m); } }
  };
  await send('Runtime.enable');

  const url = `${API}/v2/agent/${SID}/user_message`;
  const body = { content: 'hello test', is_visible: true, attached_files: null, attached_skills: null, attached_resources: null, app_context: null };
  const expr = `(async()=>{try{let r=await fetch(${JSON.stringify(url)},{method:'POST',credentials:'include',headers:{'X-Platform':'web','Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify(body)})});let t=await r.text();return JSON.stringify({s:r.status,b:t})}catch(e){return JSON.stringify({s:0,err:String(e)})}})()`;
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, timeout: 60000 });
  console.log('=== 原始 evaluate result ===');
  console.log(JSON.stringify(r, null, 2).slice(0, 2000));
  ws.close();
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
