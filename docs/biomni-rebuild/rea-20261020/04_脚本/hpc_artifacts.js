/**
 * hpc_artifacts.js —— 抓取已完成的 HPC 作业的"原始运行报告"与产物元数据
 *
 * 1) 重新拿 5 份 S3 预签名报告 URL，用 Node 直连下载（避开 CORS）
 *      dag.dot / nextflow.log / report.html / timeline.html / trace.txt
 * 2) 页面内 GET 文件列表：/v2/files/results?...  /v2/files/sessions/{sid}/...
 * 3) 试探 Nextflow weblog 端点 https://hpc.phylo.bio/v1/pipelines/{run}/weblog/{uuid}
 *
 * 用法: node hpc_artifacts.js <port> <outDir> <sessionId> <runId>
 */
'use strict';
const fs = require('fs');
const path = require('path');

const PORT = process.argv[2] || '9333';
const OUTDIR = process.argv[3] || 'D:/Bioserver/_rea_web/hpc-artifacts';
const SID = process.argv[4] || 'sess_fe126540427e';
const RUN = process.argv[5] || 'ff022398-998d-4fd2-be20-de37a328e805';
const WEBLOG_UUID = process.argv[6] || '54df606d-f6de-48dc-bcc7-b9c964a6bfc8';

const API = 'https://api.phylo.bio';
fs.mkdirSync(OUTDIR, { recursive: true });
let msgId = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const save = (n, s) => { fs.writeFileSync(path.join(OUTDIR, n), s, 'utf8'); console.log('   saved %s  %dB', n, String(s).length); };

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

  async function get(ep) {
    const url = API + ep;
    const opt = { method: 'GET', credentials: 'include', headers: { accept: 'application/json', 'X-Platform': 'web' } };
    const expr = `(async()=>{try{const r=await fetch(${JSON.stringify(url)},${JSON.stringify(opt)});let t='';try{t=await r.text();}catch(e){}return{status:r.status,body:t.slice(0,400000)};}catch(e){return{err:String(e)};}})()`;
    const rr = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    const v = (rr.result && rr.result.result && rr.result.result.value) || {};
    console.log(`  GET ${ep.slice(0, 92).padEnd(92)} -> ${String(v.status || v.err)}  ${(v.body || '').length}B`);
    return v;
  }

  // ---------- 1. 报告预签名 URL ----------
  console.log('\n== 1) 刷新报告预签名 URL ==');
  const rep = await get(`/v2/agent/${SID}/hpc-pipelines/${RUN}/reports`);
  save('reports-presigned.json', rep.body || '');
  let urls = {};
  try { urls = JSON.parse(rep.body || '{}').reports || {}; } catch (e) {}
  console.log('   keys:', Object.keys(urls));

  for (const [k, u] of Object.entries(urls)) {
    try {
      const r = await fetch(u);
      const t = await r.text();
      console.log('   download %-14s %s  %dB', k, r.status, t.length);
      save(k.replace(/[^A-Za-z0-9.]+/g, '_'), t);
    } catch (e) { console.log('   download %s FAILED %s', k, e); }
    await sleep(200);
  }

  // ---------- 2. 产物文件 ----------
  console.log('\n== 2) 结果文件清单 ==');
  for (const [n, ep] of [
    ['files-results', `/v2/files/results?limit=100`],
    ['files-tree', `/v2/files/tree?path=`],
    ['files-all', `/v2/files/all?limit=100`],
    ['files-session', `/v2/files/sessions/${SID}/?limit=100`]
  ]) {
    const r = await get(ep);
    if (r.body) save(n + '.json', r.body);
    await sleep(300);
  }

  // ---------- 3. weblog 契约 ----------
  console.log('\n== 3) 试探 Nextflow weblog ==');
  const wl = `https://hpc.phylo.bio/v1/pipelines/${RUN}/weblog/${WEBLOG_UUID}`;
  for (const m of ['GET', 'POST']) {
    const expr = `(async()=>{try{const r=await fetch(${JSON.stringify(wl)},{method:${JSON.stringify(m)},credentials:'include',headers:{'Content-Type':'application/json'}${m === 'POST' ? ',body:JSON.stringify({probe:true})' : ''}});let t='';try{t=await r.text();}catch(e){}return{status:r.status,ct:r.headers.get('content-type'),body:t.slice(0,3000)};}catch(e){return{err:String(e)};}})()`;
    const rr = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    const v = (rr.result && rr.result.result && rr.result.result.value) || {};
    console.log('   %s weblog -> %s  %s', m, String(v.status || v.err), String(v.body || '').slice(0, 300));
    save(`weblog_${m}.txt`, JSON.stringify(v, null, 2));
    await sleep(300);
  }

  // ---------- 4. 其它补充端点 ----------
  console.log('\n== 4) 补充端点 ==');
  for (const [n, ep] of [
    ['app_state', `/v2/agent/${SID}/app_state`],
    ['machine-packages', `/v2/agent/${SID}/machine-packages`],
    ['machines', `/v2/agent/${SID}/machines`],
    ['queue-status', `/v2/queue/status`],
    ['pipelines-catalog', `/v2/pipelines/catalog`]
  ]) {
    const r = await get(ep);
    if (r.body) save(n + '.json', r.body);
    await sleep(300);
  }

  console.log('\nDONE ->', OUTDIR);
  try { ws.close(); } catch (e) {}
  process.exit(0);
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
