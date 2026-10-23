/**
 * r7_skills.js —— 第7轮：抓 HPC/Nextflow 技能 SKILL.md 全文 + nf-core 模块索引 + 计费(带 org_id)
 * 全部为 GET，零额度消耗。
 *
 * 用法: node r7_skills.js <port> <outdir>
 */
'use strict';
const fs = require('fs');
const PORT = process.argv[2] || '9333';
const OUTDIR = process.argv[3] || 'D:/Bioserver/_rea_web/r7';
fs.mkdirSync(OUTDIR, { recursive: true });
const API = 'https://api.phylo.bio';
const ORG = '41ef6a6c-033e-47b4-9458-905e8e3f3754';
const SID = 'sess_fe126540427e';
const RUN = 'ff022398-998d-4fd2-be20-de37a328e805';

const SKILLS = {
  'nextflow-module-author': 'skill_a17672704d3aebe3732a6019c9abf454',
  'nextflow-from-analysis': 'skill_3b0f28f5e91e373bd891d0fcc1078bde',
  'nextflow-hpc-validate': 'skill_d4b0864d45f94e9f8e11e696a7908ea5',
  'rnaseq-fastq-to-counts': 'skill_b6b5b3b7da495f7833229bedd699bc7a'
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const pages = list.filter((x) => x.type === 'page');
  let target = pages.find((p) => p.url.includes('biomni.phylo.bio'));
  if (!target) {
    // 主动导航
    target = pages[0];
    const ws0 = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r) => { ws0.onopen = r; });
    ws0.send(JSON.stringify({ id: 1, method: 'Page.navigate', params: { url: `https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/${SID}` } }));
    await sleep(15000);
    ws0.close();
  }
  if (!target) { console.log('NO TARGET'); process.exit(2); }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let id = 0;
  const waiters = new Map();
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  console.log('CDP OK ->', target.url);
  function send(method, params) {
    const i = ++id;
    ws.send(JSON.stringify({ id: i, method, params: params || {} }));
    return new Promise((r) => waiters.set(i, r));
  }
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id) { const cb = waiters.get(m.id); if (cb) { waiters.delete(m.id); cb(m); } }
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable', { maxResourceBufferSize: 80 * 1024 * 1024, maxTotalBufferSize: 400 * 1024 * 1024 });

  // 页面内 fetch（带 cookie + X-Platform）
  async function get(url, tries = 4) {
    const expr = `(async()=>{try{let r=await fetch(${JSON.stringify(url)},{credentials:'include',headers:{'X-Platform':'web'}});let t=await r.text();return JSON.stringify({s:r.status,ct:r.headers.get('content-type'),b:t})}catch(e){return JSON.stringify({s:0,err:String(e)})}})()`;
    for (let k = 0; k < tries; k++) {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, timeout: 60000 });
      const v = (((r.result || {}).result || {}).value) || '';
      let o = null;
      try { o = JSON.parse(v); } catch (e) { o = null; }
      if (o && o.s === 200) return o;
      if (o && o.s && o.s !== 0) return o;       // 真实 HTTP 错误直接返回
      console.log(`   retry ${k + 1} ${url} -> ${v.slice(0, 120)}`);
      await sleep(2500);
    }
    return { s: -1, err: 'giveup' };
  }

  const log = [];
  async function grab(name, url, asText) {
    const o = await get(url);
    console.log(`  [${o.s}] ${name}  ${(o.b || '').length} chars`);
    log.push({ name, url, status: o.s, chars: (o.b || '').length, ct: o.ct, err: o.err });
    if (o.s === 200) {
      const ext = asText ? '.md' : '.json';
      fs.writeFileSync(`${OUTDIR}/${name}${ext}`, o.b, 'utf8');
    }
    return o;
  }

  console.log('\n== 1) 技能文件树 ==');
  for (const [nm, sid] of Object.entries(SKILLS)) {
    await grab(`${nm}__files`, `${API}/v2/know-how/skills/${sid}/files`);
  }

  console.log('\n== 2) SKILL.md 全文 (entrypoint) ==');
  for (const [nm, sid] of Object.entries(SKILLS)) {
    await grab(`${nm}__SKILL`, `${API}/v2/know-how/skills/${sid}/entrypoint`, true);
  }

  console.log('\n== 3) nf-core 模块索引 (检索后端) ==');
  await grab('nfcore_index',
    `${API}/v2/know-how/skills/skill_a17672704d3aebe3732a6019c9abf454/files/${encodeURIComponent('references/nf-core-index.json')}?projection=published`);

  console.log('\n== 4) 计费 / 额度 (带 org_id) ==');
  await grab('prepaid_credits', `${API}/billing/prepaid-credits?org_id=${ORG}`);
  await grab('subscription', `${API}/billing/subscription?org_id=${ORG}`);
  await grab('billing_details', `${API}/billing/billing-details?org_id=${ORG}`);
  await grab('payment_method', `${API}/billing/payment-method?org_id=${ORG}`);

  console.log('\n== 5) HPC 作业日志 ==');
  const jobs = await grab('hpc_jobs', `${API}/v2/agent/${SID}/hpc-jobs`);
  if (jobs.s === 200) {
    try {
      const arr = JSON.parse(jobs.b);
      for (const j of (Array.isArray(arr) ? arr : [])) {
        const jid = j.job_id || j.id || j.run_id;
        if (jid) await grab(`hpcjob_${jid}_logs`, `${API}/v2/agent/${SID}/hpc-jobs/${jid}/logs?tail=500`);
      }
    } catch (e) { console.log('  parse err', e.message); }
  }
  await grab('hpc_pipeline_logs', `${API}/v2/agent/${SID}/hpc-pipelines/${RUN}/logs?tail=500`);

  fs.writeFileSync(`${OUTDIR}/_manifest.json`, JSON.stringify(log, null, 2), 'utf8');
  console.log('\n== 清单 ==');
  for (const l of log) console.log(`  ${l.status}  ${String(l.chars).padStart(8)}  ${l.name}`);
  ws.close();
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
