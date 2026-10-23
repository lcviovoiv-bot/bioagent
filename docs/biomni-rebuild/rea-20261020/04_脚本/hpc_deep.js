/**
 * hpc_deep.js —— 已完成的 HPC 流水线深度取证: dag / tasks / task log / reports / lineage
 * 用法: node hpc_deep.js <port> <out.ndjson> <sessionId> <runId>
 * 全 GET, 只读。
 */
'use strict';
const fs = require('fs');
const PORT = process.argv[2] || '9333';
const OUT = process.argv[3] || 'D:/Bioserver/_rea_web/hpc-deep.ndjson';
const SID = process.argv[4] || 'sess_fe126540427e';
const RUN = process.argv[5] || '';

const API = 'https://api.phylo.bio';
fs.writeFileSync(OUT, '');
const t0 = Date.now();
let msgId = 0;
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
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id) { const cb = waiters.get(m.id); if (cb) { waiters.delete(m.id); cb(m); } } };
  await send('Runtime.enable');
  console.log('CONNECTED', target.url);

  const outDir = OUT.replace(/\.ndjson$/, '') + '-json';
  fs.mkdirSync(outDir, { recursive: true });

  async function get(ep) {
    const url = API + ep;
    const opt = { method: 'GET', credentials: 'include', headers: { accept: 'application/json', 'X-Platform': 'web' } };
    const expr = `(async()=>{try{const r=await fetch(${JSON.stringify(url)},${JSON.stringify(opt)});let t='';try{t=await r.text();}catch(e){}return{status:r.status,body:t.slice(0,400000)};}catch(e){return{err:String(e)};}})()`;
    const rr = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    const v = (rr.result && rr.result.result && rr.result.result.value) || {};
    console.log(`  GET ${ep.slice(0, 96).padEnd(96)} -> ${String(v.status || v.err)}  ${(v.body || '').length}B`);
    rec({ ep, status: v.status, len: (v.body || '').length });
    return v;
  }

  const base = `/v2/agent/${SID}`;
  let runId = RUN;
  if (!runId) {
    const r = await get(`${base}/hpc-pipelines`);
    if (r.body) fs.writeFileSync(`${outDir}/hpc-pipelines.json`, r.body, 'utf8');
    try { runId = (JSON.parse(r.body) || [])[0].run_id; } catch (e) {}
  }
  console.log('runId =', runId);
  if (!runId) { console.log('NO RUN'); process.exit(2); }

  const P = `${base}/hpc-pipelines/${runId}`;
  const jobs = [
    ['info', `${P}/info`],
    ['dag', `${P}/dag`],
    ['tasks', `${P}/tasks`],
    ['reports', `${P}/reports`],
    ['logs', `${P}/logs?tail=500`]
  ];
  for (const [label, ep] of jobs) {
    const r = await get(ep);
    if (r.body) fs.writeFileSync(`${outDir}/${label}.json`, r.body, 'utf8');
    await sleep(300);
  }

  // 逐 process 拉 tasks + lineage/outputs
  let tasks = null;
  try { tasks = JSON.parse(fs.readFileSync(`${outDir}/tasks.json`, 'utf8')); } catch (e) {}
  const procs = new Set();
  if (tasks && Array.isArray(tasks.tasks)) {
    for (const t of tasks.tasks) {
      if (t.process) procs.add(t.process);
      if (t.task_id) {
        const r = await get(`${P}/tasks/${t.task_id}/log?tail=200`);
        if (r.body) fs.writeFileSync(`${outDir}/tasklog_${t.task_id.slice(0, 12)}.json`, r.body, 'utf8');
        await sleep(200);
      }
    }
  }
  console.log('processes from tasks:', [...procs]);
  for (const p of procs) {
    const r = await get(`${P}/tasks?process=${encodeURIComponent(p)}`);
    if (r.body) fs.writeFileSync(`${outDir}/tasks_${p.replace(/[^A-Za-z0-9]+/g, '_')}.json`, r.body, 'utf8');
    const r2 = await get(`${P}/lineage/outputs?process=${encodeURIComponent(p)}`);
    if (r2.body) fs.writeFileSync(`${outDir}/lineage_${p.replace(/[^A-Za-z0-9]+/g, '_')}.json`, r2.body, 'utf8');
    await sleep(250);
  }

  // lineage/output?path=  —— 先用已知路径试探
  const paths = ['results/fastq/SRR9984183_1.fastq.gz', 'results/metadata', 'results'];
  for (const pth of paths) {
    const r = await get(`${P}/lineage/output?path=${encodeURIComponent(pth)}`);
    if (r.body) fs.writeFileSync(`${outDir}/lineage_out_${pth.replace(/[^A-Za-z0-9]+/g, '_')}.json`, r.body, 'utf8');
    await sleep(250);
  }

  // 会话侧消息尾部(看 agent 最终总结)
  const m = await get(`${base}/messages?limit=60`);
  if (m.body) fs.writeFileSync(`${outDir}/messages-tail.json`, m.body, 'utf8');

  console.log('\nDONE ->', outDir);
  try { ws.close(); } catch (e) {}
  process.exit(0);
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
