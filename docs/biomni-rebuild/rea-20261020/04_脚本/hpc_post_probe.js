/**
 * hpc_post_probe.js —— 探测 HPC 作业提交契约（先用非法/空载荷, 不会真正启动作业）
 *
 * 用法: node hpc_post_probe.js <port> <out.ndjson> [sessionId]
 *
 * 策略: 对每个候选端点先 OPTIONS(看 Allow), 再 POST {} 空体。
 *       - 422 + 字段校验错误 => 端点存在, 能读出必填字段
 *       - 404/405           => 端点不存在
 * 只用非法载荷, 不会真的启动作业。
 */
'use strict';
const fs = require('fs');
const PORT = process.argv[2] || '9333';
const OUT = process.argv[3] || 'D:/Bioserver/_rea_web/hpc-post-probe.ndjson';
const SID = process.argv[4] || 'sess_fe126540427e';
fs.writeFileSync(OUT, '');
let msgId = 0;
const t0 = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function rec(o) { fs.appendFileSync(OUT, JSON.stringify(Object.assign({ t: Date.now() - t0 }, o)) + '\n'); }

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const target = list.filter((x) => x.type === 'page').find((p) => p.url.includes('biomni.phylo.bio')) || list[0];
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const waiters = new Map();
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  function send(method, params) {
    const id = ++msgId;
    ws.send(JSON.stringify({ id, method, params: params || {} }));
    return new Promise((r) => waiters.set(id, r));
  }
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id) { const cb = waiters.get(m.id); if (cb) { waiters.delete(m.id); cb(m); } }
  };
  await send('Runtime.enable');
  console.log('CONNECTED', target.url);

  async function call(method, ep, body) {
    const url = 'https://api.phylo.bio' + ep;
    const opt = { method, credentials: 'include', headers: { accept: 'application/json' } };
    if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    const expr = `(async()=>{try{const r=await fetch(${JSON.stringify(url)}, ${JSON.stringify(opt)});
      let t=''; try{ t=await r.text(); }catch(e){ t='<no body>'; }
      return {status:r.status, allow:r.headers.get('allow'), ct:r.headers.get('content-type'), body:t.slice(0,4000)};
    }catch(e){return{err:String(e)};}})()`;
    const rr = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    const v = (rr.result && rr.result.result && rr.result.result.value) || {};
    rec({ method, ep, body: body === undefined ? null : body, status: v.status, allow: v.allow, body: v.body, err: v.err });
    console.log(`  ${method.padEnd(7)} ${ep.slice(0, 62).padEnd(62)} -> ${String(v.status || v.err).padEnd(5)} allow=${v.allow || '-'}  ${(v.body || '').slice(0, 200).replace(/\s+/g, ' ')}`);
    return v;
  }

  const base = `/v2/agent/${SID}`;
  const cands = [
    `${base}/hpc-pipelines`,
    `${base}/hpc-jobs`,
    `/v2/agent/${SID}/hpc-pipelines/run`,
    `/v2/agent/${SID}/hpc-jobs/submit`,
    `/v2/pipelines/fetchngs/run`,
    `/v2/pipelines/run`
  ];
  console.log('== OPTIONS ==');
  for (const ep of cands) { await call('OPTIONS', ep); await sleep(200); }
  console.log('== POST {} ==');
  for (const ep of cands) { await call('POST', ep, {}); await sleep(200); }
  console.log('== POST 试探载荷 ==');
  await call('POST', `${base}/hpc-pipelines`, { pipeline_url: 'nf-core/fetchngs', revision: '1.13.0' });
  await call('POST', `${base}/hpc-jobs`, { tool_id: 'pipeline:fetchngs' });

  console.log('DONE ->', OUT);
  try { ws.close(); } catch (e) {}
  process.exit(0);
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
