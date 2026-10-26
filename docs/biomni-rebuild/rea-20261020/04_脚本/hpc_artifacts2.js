/**
 * hpc_artifacts2.js —— 补齐: Nextflow 原始报告 + 产物文件本体 + weblog 试探
 * 用法: node hpc_artifacts2.js <port> <outDir> <sessionId> <runId> [idsFile]
 */
'use strict';
const fs = require('fs');
const path = require('path');

const PORT = process.argv[2] || '9333';
const OUTDIR = process.argv[3] || 'D:/Bioserver/_rea_web/hpc-artifacts';
const SID = process.argv[4] || 'sess_fe126540427e';
const RUN = process.argv[5] || 'ff022398-998d-4fd2-be20-de37a328e805';

const API = 'https://api.phylo.bio';
fs.mkdirSync(OUTDIR, { recursive: true });
let msgId = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const save = (n, s) => {
  try { fs.writeFileSync(path.join(OUTDIR, n), typeof s === 'string' ? s : Buffer.from(s), 'utf8'); } catch (e) { fs.writeFileSync(path.join(OUTDIR, n), s); }
  console.log('   saved %-42s %dB', n, (s && s.length) || 0);
};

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
  // 等页面就绪
  await send('Page.navigate', { url: `https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/${SID}` });
  await sleep(15000);

  async function get(ep, tries) {
    const url = API + ep;
    const opt = { method: 'GET', credentials: 'include', headers: { accept: 'application/json', 'X-Platform': 'web' } };
    const expr = `(async()=>{try{const r=await fetch(${JSON.stringify(url)},${JSON.stringify(opt)});let t='';try{t=await r.text();}catch(e){}return{status:r.status,body:t.slice(0,400000)};}catch(e){return{err:String(e)};}})()`;
    for (let i = 0; i < (tries || 3); i++) {
      const rr = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      const v = (rr.result && rr.result.result && rr.result.result.value) || {};
      if (v.status !== undefined) {
        console.log(`  GET ${ep.slice(0, 88).padEnd(88)} -> ${v.status}  ${(v.body || '').length}B`);
        return v;
      }
      console.log(`  GET ${ep.slice(0, 88)} retry#${i + 1} (${v.err})`);
      await sleep(2500);
    }
    return {};
  }

  // ---- 1. 报告 ----
  console.log('\n== 1) 报告预签名 URL ==');
  const rep = await get(`/v2/agent/${SID}/hpc-pipelines/${RUN}/reports`, 4);
  if (rep.body) save('reports-presigned.json', rep.body);
  let urls = {};
  try { urls = JSON.parse(rep.body || '{}').reports || {}; } catch (e) {}
  console.log('   keys:', Object.keys(urls).join(', '));
  for (const [k, u] of Object.entries(urls)) {
    try {
      const r = await fetch(u);
      const t = await r.text();
      console.log('   dl %-14s HTTP %s  %dB', k, r.status, t.length);
      if (r.ok) save(k.replace(/[^A-Za-z0-9.]+/g, '_'), t);
    } catch (e) { console.log('   dl %s FAILED %s', k, e); }
    await sleep(200);
  }

  // ---- 2. 产物文件本体 ----
  console.log('\n== 2) 产物文件本体 ==');
  const ids = [
    ['fastq_SRX6725035_SRR9984183.fastq.gz', '549fd9cd-9e52-4ba9-94f6-1931ea87e9cb'],
    ['fastq_md5', 'f4233ade-d536-4d5b-974c-2302b0a253fc'],
    ['metadata_SRR9984183.runinfo_ftp.tsv', 'e808bb74-f202-450f-9143-03b95bdc617c'],
    ['samplesheet_samplesheet.csv', '34a0fed7-0133-4a0b-8b42-2919f4c0b015'],
    ['samplesheet_multiqc_config.yml', '28608ae2-1ef2-488b-8008-4899a8df9b05'],
    ['samplesheet_id_mappings.csv', '88e96b82-b516-4fc1-a0bc-b48f715f4959'],
    ['pipeline_info_params', 'ab0cb13c-3145-4c9a-a4bc-58ddc1f51e27'],
    ['pipeline_info_software_versions.yml', 'fb4ec7f2-6523-46af-8623-a5789ed2e4be'],
    ['execution_trace_worker-0.ipynb', '980302fd-0abb-4ca6-996e-676db32fb31b']
  ];
  for (const [name, rid] of ids) {
    const r = await get(`/v2/files/results/${rid}/download`, 3);
    if (!r.body) continue;
    let dl = null;
    try { dl = JSON.parse(r.body).download_url; } catch (e) {}
    if (!dl) { console.log('   %s: no url (%s)', name, String(r.body).slice(0, 120)); continue; }
    try {
      const rr = await fetch(dl);
      const t = await rr.text();
      console.log('   dl %-38s HTTP %s  %dB', name, rr.status, t.length);
      save(name, t);
    } catch (e) { console.log('   dl %s FAILED %s', name, e); }
    await sleep(250);
  }

  // ---- 3. weblog (Node 直连, 无 CORS) ----
  console.log('\n== 3) weblog 直连试探 ==');
  const wl = `https://hpc.phylo.bio/v1/pipelines/${RUN}/weblog/54df606d-f6de-48dc-bcc7-b9c964a6bfc8`;
  for (const m of ['GET', 'POST']) {
    try {
      const r = await fetch(wl, {
        method: m,
        headers: { 'Content-Type': 'application/json' },
        body: m === 'POST' ? JSON.stringify({ probe: true }) : undefined
      });
      const t = await r.text();
      console.log('   %s -> %s %s  %s', m, r.status, r.headers.get('content-type'), t.slice(0, 200));
      save(`weblog_node_${m}.txt`, `HTTP ${r.status}\n${t.slice(0, 4000)}`);
    } catch (e) { console.log('   %s FAILED %s', m, e); }
  }

  console.log('\nDONE ->', OUTDIR);
  try { ws.close(); } catch (e) {}
  process.exit(0);
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
