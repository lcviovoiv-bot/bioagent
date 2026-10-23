/**
 * hpc_status.js —— 只读状态检查: 会话是否空闲 / 有没有跑着的 HPC 作业 / 配额
 *
 * 用法: node hpc_status.js <port> <out.json> [sessionId]
 * 全程 GET, 不产生任何写入。
 */
'use strict';
const fs = require('fs');
const PORT = process.argv[2] || '9333';
const OUT = process.argv[3] || 'D:/Bioserver/_rea_web/hpc-status.json';
const SID = process.argv[4] || 'sess_fe126540427e';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let msgId = 0;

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

  async function get(ep, slice) {
    const url = 'https://api.phylo.bio' + ep;
    const opt = { method: 'GET', credentials: 'include', headers: { accept: 'application/json', 'X-Platform': 'web' } };
    const expr = `(async()=>{try{const r=await fetch(${JSON.stringify(url)}, ${JSON.stringify(opt)});
      let t=''; try{ t=await r.text(); }catch(e){ t=''; }
      return {status:r.status, body:t.slice(0,${slice || 4000})};
    }catch(e){return{err:String(e)};}})()`;
    const rr = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    const v = (rr.result && rr.result.result && rr.result.result.value) || {};
    console.log(`  GET ${ep.slice(0, 70).padEnd(70)} -> ${String(v.status || v.err)}`);
    return v;
  }

  const base = `/v2/agent/${SID}`;
  const out = { sessionId: SID, ts: new Date().toISOString() };
  out.task = await get(base);
  out.hpcPipelines = await get(`${base}/hpc-pipelines`);
  out.hpcJobs = await get(`${base}/hpc-jobs`);
  out.hpcLimits = await get(`${base}/hpc-limits`);
  out.machines = await get(`${base}/machines`);
  out.backgroundProcesses = await get(`${base}/background-processes`);
  out.gpuSandboxes = await get(`${base}/gpu-sandboxes`);
  out.queueStatus = await get(`/v2/queue/status`);

  fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
  console.log('\n===== 摘要 =====');
  try {
    const t = JSON.parse(out.task.body || '{}');
    console.log('session_status :', t.session_status);
    console.log('last_user_msg  :', String(t.last_user_message || '').slice(0, 160));
    console.log('last_assist_msg:', String(t.last_assistant_message || '').slice(0, 160));
  } catch (e) { console.log('task parse fail', out.task.body && out.task.body.slice(0, 300)); }
  console.log('hpc-pipelines  :', (out.hpcPipelines.body || '').slice(0, 400));
  console.log('hpc-jobs       :', (out.hpcJobs.body || '').slice(0, 400));
  console.log('hpc-limits     :', (out.hpcLimits.body || '').slice(0, 300));
  console.log('machines       :', (out.machines.body || '').slice(0, 300));
  console.log('bg-processes   :', (out.backgroundProcesses.body || '').slice(0, 400));
  console.log('queue/status   :', (out.queueStatus.body || '').slice(0, 300));
  console.log('\nDONE ->', OUT);
  try { ws.close(); } catch (e) {}
  process.exit(0);
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
