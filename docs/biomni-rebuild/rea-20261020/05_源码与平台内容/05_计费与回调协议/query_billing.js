// r17/query_billing.js — 查询额度详情：prepaid-credits + balance + subscription
'use strict';
const fs = require('fs');
const PORT = '9333';
const OUTDIR = 'D:/Bioserver/_rea_web/r17';
const API = 'https://api.phylo.bio';
const ORG = '41ef6a6c-033e-47b4-9458-905e8e3f3754';

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const target = list.find((x) => x.type === 'page' && x.url.includes('biomni.phylo.bio'));
  if (!target) { console.log('NO TARGET'); process.exit(2); }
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

  async function get(path) {
    const url = API + path;
    const expr = `(async()=>{try{let r=await fetch(${JSON.stringify(url)},{credentials:'include',headers:{'X-Platform':'web'}});let t=await r.text();return JSON.stringify({s:r.status,b:t})}catch(e){return JSON.stringify({s:0,err:String(e)})}})()`;
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, timeout: 30000 });
    const v = (((r.result || {}).result || {}).value) || '';
    let o = null; try { o = JSON.parse(v); } catch (e) { o = null; }
    return o;
  }

  const out = {};
  out.prepaid_credits = await get(`/billing/prepaid-credits?org_id=${ORG}`);
  out.balance = await get(`/billing/balance?org_id=${ORG}`);
  out.subscription = await get(`/billing/subscription?org_id=${ORG}`);
  out.billing_details = await get(`/billing/billing-details?org_id=${ORG}`);

  fs.writeFileSync(`${OUTDIR}/billing_query.json`, JSON.stringify(out, null, 2));
  for (const [k, v] of Object.entries(out)) {
    console.log(`\n=== ${k} (status ${v && v.s}) ===`);
    console.log((v && v.b || '').slice(0, 1200));
  }
  ws.close();
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
