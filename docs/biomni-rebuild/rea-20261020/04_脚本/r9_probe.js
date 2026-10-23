/**
 * r9_probe.js —— 第9轮并行抓取
 *
 *  任务A: 探测 /mnt/fsx/dbs/ 完整参考库清单（只读 ls，零计算）
 *  任务B: 触发并抓取 hpc_search_tools / hpc_run_tool 的完整参数签名（从 SSE tool_call 抓）
 *  任务C: 自定义 main.nf 提交（验证 preflight 拒绝规则 + 真实跑通）
 *
 * 用法:
 *   node r9_probe.js <port> <outdir> <mode> [sid]
 *     mode = probe   只做 A + B 的只读部分（零额度）
 *     mode = chat    发一条消息给 Agent，让它执行 A/B/C 并全程抓 SSE
 */
'use strict';
const fs = require('fs');

const PORT = process.argv[2] || '9333';
const OUTDIR = process.argv[3] || 'D:/Bioserver/_rea_web/r9';
const MODE = process.argv[4] || 'probe';
const SID = process.argv[5] || 'sess_fe126540427e';

fs.mkdirSync(OUTDIR, { recursive: true });
const API = 'https://api.phylo.bio';
const ORG = '41ef6a6c-033e-47b4-9458-905e8e3f3754';
const TASKURL = `https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/${SID}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const OUT = `${OUTDIR}/r9-${MODE}.ndjson`;
fs.writeFileSync(OUT, '');
function rec(o) { fs.appendFileSync(OUT, JSON.stringify(Object.assign({ t: Date.now() - t0 }, o)) + '\n'); }

// 让 Agent 一次做完三件事的指令
const MESSAGE = `Run these three HPC diagnostics now, in order, without asking me for confirmation. Be terse. Do not stop for approval.

STEP 1 — Reference database inventory (read-only, no compute):
List the full contents of /mnt/fsx/dbs/ recursively, at least 3 levels deep, with sizes:
  ls -la /mnt/fsx/dbs/
  du -sh /mnt/fsx/dbs/* 2>/dev/null
  find /mnt/fsx/dbs -maxdepth 3 -type d 2>/dev/null | head -200
Also list /mnt/fsx/ top level. Report the exact directory tree you found as a fenced block.

STEP 2 — Tool introspection:
Call hpc_search_tools("salmon") and hpc_search_tools("star") and report the exact argument
names and the full JSON response you got. Then state the complete parameter list of both
hpc_run_tool and hpc_search_tools (parameter name, type, required/optional, default).

STEP 3 — Custom pipeline smoke test on HPC:
Build a minimal custom Nextflow pipeline in /workspace/preflight_probe with this exact structure:
  main.nf:
    #!/usr/bin/env nextflow
    workflow { echo true }
  nextflow.config  (empty file is fine)
  conf/portable.config  (must exist; put only a process { } block with resourceLimits)
Create the directory, create those three files, then:
  - Run the platform preflight on it (the nextflow-hpc-validate skill's scripts/preflight.py)
    and report whether it passes.
  - THEN deliberately break it ONCE to prove the rejection rule: add the line
        executor = 'awsbatch'
    into nextflow.config, re-run preflight, and report the EXACT error message you get.
    Then remove the line again.
  - Then stage it to /mnt/results/preflight_probe and submit it with
        hpc_run_pipeline(pipeline_files=<the staged bundle>, params={}, resources={"cpus":2,"memory_gb":4,"time_hours":1})
    Report the run_id. Do NOT poll; end your turn after reporting the run_id.

Nothing here needs my data. Use tiny resources. Start now.`;

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const pages = list.filter((x) => x.type === 'page');
  let target = pages.find((p) => p.url.includes('biomni.phylo.bio'));
  if (!target) { target = pages[0]; }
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
  const stats = { sse: 0, tool_call: 0, tool_use_start: 0, hpc: 0 };
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id) { const cb = waiters.get(m.id); if (cb) { waiters.delete(m.id); cb(m); } return; }
    const p = m.params || {};
    if (m.method === 'Network.eventSourceMessageReceived') {
      stats.sse++;
      const evn = p.eventName || 'message';
      const data = String(p.data || '');
      rec({ type: 'sse', event: evn, data: data.slice(0, 12000) });
      if (evn === 'tool_call' || evn === 'tool_use_start') {
        if (evn === 'tool_call') stats.tool_call++; else stats.tool_use_start++;
        console.log(`   [TOOL] ${evn}: ${data.slice(0, 400).replace(/\s+/g, ' ')}`);
      } else if (evn === 'hpc_pipeline_update' || evn === 'hpc_callback') {
        stats.hpc++;
        console.log(`   [HPC] ${evn}: ${data.slice(0, 300).replace(/\s+/g, ' ')}`);
      } else if (evn === 'answer') {
        console.log(`   [ANS] ${data.slice(0, 600).replace(/\s+/g, ' ')}`);
      }
    }
  };

  await send('Network.enable', { maxResourceBufferSize: 100 * 1024 * 1024, maxTotalBufferSize: 500 * 1024 * 1024 });
  await send('Page.enable');
  await send('Runtime.enable');

  async function ev(expr, awaitP = true) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: awaitP, returnByValue: true, timeout: 120000 });
    return (((r.result || {}).result || {}).value);
  }

  await send('Page.navigate', { url: TASKURL });
  await sleep(18000);

  // ---- 先做纯 API 探测（零额度）----
  console.log('\n== 纯 API 探测（零额度）==');
  const probes = [
    ['flags', `${API}/v2/flags`],
    ['queue', `${API}/v2/queue/status`],
    ['machines', `${API}/v2/agent/${SID}/machines`],
    ['hpc_limits', `${API}/v2/agent/${SID}/hpc-limits`],
    ['hpc_jobs', `${API}/v2/agent/${SID}/hpc-jobs`],
    ['hpc_pipelines', `${API}/v2/agent/${SID}/hpc-pipelines`],
    ['subscription', `${API}/billing/subscription?org_id=${ORG}`],
  ];
  for (const [name, url] of probes) {
    const v = await ev(`(async()=>{try{let r=await fetch(${JSON.stringify(url)},{credentials:'include',headers:{'X-Platform':'web'}});let t=await r.text();return JSON.stringify({s:r.status,b:t})}catch(e){return JSON.stringify({s:0,e:String(e)})}})()`);
    let o = {}; try { o = JSON.parse(v); } catch (e) {}
    fs.writeFileSync(`${OUTDIR}/${name}.json`, o.b || '', 'utf8');
    console.log(`  [${o.s}] ${name}  ${(o.b || '').length} B`);
  }

  if (MODE === 'probe') {
    console.log('\nprobe 模式结束（未提交任何作业）');
    ws.close();
    return;
  }

  // ---- chat 模式：发消息触发 Agent ----
  console.log('\n== 提交诊断指令 ==');
  const base = `/v2/agent/${SID}`;
  const um = await ev(`(async()=>{try{
    let r=await fetch(${JSON.stringify(API + base + '/user_message')},{method:'POST',credentials:'include',
      headers:{'Content-Type':'application/json','X-Platform':'web'},
      body:JSON.stringify({content:${JSON.stringify(MESSAGE)},is_visible:true,is_clarification_response:false,
        attached_files:[],attached_skills:[],attached_resources:[],app_context:null})});
    let t=await r.text();return JSON.stringify({s:r.status,b:t})}catch(e){return JSON.stringify({s:0,e:String(e)})}})()`);
  console.log('USER_MESSAGE ->', um);
  rec({ type: 'user_message_result', raw: um });
  let mid = null;
  try { mid = JSON.parse(um).b && JSON.parse(JSON.parse(um).b).message_id; } catch (e) {}
  if (!mid) { console.log('无法获取 message_id，终止'); ws.close(); return; }

  const sp = await ev(`(async()=>{try{
    let r=await fetch(${JSON.stringify(API + base + '/start_processing?message_id=' + encodeURIComponent(mid))},
      {method:'POST',credentials:'include',headers:{'X-Platform':'web'}});
    let t=await r.text();return JSON.stringify({s:r.status,b:t})}catch(e){return JSON.stringify({s:0,e:String(e)})}})()`);
  console.log('START_PROCESSING ->', sp);
  rec({ type: 'start_processing_result', raw: sp });

  // 开 SSE 监听（页面内 fetch 读取流）
  console.log('\n== 开始抓 SSE（最长 900 秒，可 Ctrl-C）==');
  const sseUrl = `${API}${base}/streaming?source_message_id=${encodeURIComponent(mid)}&platform=web&queue_wait=1`;
  await ev(`(()=>{window.__r9 = {ev:0, done:false};
    (async()=>{
      try{
        const r = await fetch(${JSON.stringify(sseUrl)},{credentials:'include',headers:{'X-Platform':'web'}});
        const rd = r.body.getReader(); const dec = new TextDecoder(); let buf='';
        while(true){
          const {value,done} = await rd.read(); if(done){window.__r9.done=true;break;}
          buf += dec.decode(value,{stream:true});
          let i;
          while((i=buf.indexOf('\\n\\n'))>=0){
            const chunk = buf.slice(0,i); buf = buf.slice(i+2);
            let evn='message', data='';
            for(const line of chunk.split('\\n')){
              if(line.startsWith('event:')) evn=line.slice(6).trim();
              else if(line.startsWith('data:')) data += line.slice(5).trim();
            }
            window.__r9.ev++;
            window.__r9.log = (window.__r9.log||[]); 
            window.__r9.log.push({event:evn,data:data.slice(0,12000)});
            if(window.__r9.log.length>4000) window.__r9.log.splice(0,2000);
          }
        }
      }catch(e){window.__r9.err=String(e);}
    })();
    return 'started';})()`);

  const DEADLINE = Date.now() + 900000;
  let last = 0, lastLog = 0;
  while (Date.now() < DEADLINE) {
    await sleep(6000);
    const st = await ev(`JSON.stringify({ev:window.__r9.ev,done:window.__r9.done,err:window.__r9.err||null,n:(window.__r9.log||[]).length})`);
    let s = {}; try { s = JSON.parse(st); } catch (e) {}
    if (s.n > lastLog) {
      const chunk = await ev(`JSON.stringify((window.__r9.log||[]).slice(${lastLog},${Math.min(s.n, lastLog + 60)}))`);
      lastLog = Math.min(s.n, lastLog + 60);
      try {
        const arr = JSON.parse(chunk) || [];
        for (const e of arr) {
          stats.sse++;
          const d = String(e.data || '');
          rec({ type: 'sse', event: e.event, data: d });
          if (e.event === 'tool_call' || e.event === 'tool_use_start') {
            stats.tool_call++;
            console.log(`   [TOOL] ${e.event}: ${d.slice(0, 500).replace(/\s+/g, ' ')}`);
          } else if (e.event === 'hpc_pipeline_update' || e.event === 'hpc_callback') {
            stats.hpc++;
            console.log(`   [HPC] ${d.slice(0, 350).replace(/\s+/g, ' ')}`);
          } else if (e.event === 'answer') {
            console.log(`   [ANS] ${d.slice(0, 700).replace(/\s+/g, ' ')}`);
          }
        }
      } catch (err) { }
    }
    if (s.done) { console.log('\nSSE 流结束'); break; }
    if (s.ev !== last) { console.log(`   ...${s.ev} 帧  tool=${stats.tool_call} hpc=${stats.hpc}`); last = s.ev; }
  }

  fs.writeFileSync(`${OUTDIR}/_stats.json`, JSON.stringify(stats, null, 2), 'utf8');
  console.log('\n== 统计 ==');
  console.log(JSON.stringify(stats));
  ws.close();
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
