/**
 * hpc_submit.js —— 用页面内 fetch 直接 POST 提交 HPC 作业，并全程抓证
 *
 * 用法:
 *   node hpc_submit.js <port> <seconds> <out.ndjson> <sessionId> <mode> [messageFile]
 *     mode = dry    只查状态 + 开 SSE 监听（不提交，零消耗）
 *     mode = submit 真正 POST user_message + start_processing
 *
 * 提交契约（从前端 bundle 88189 / composer 模块逆向得到）:
 *   1) POST https://api.phylo.bio/v2/agent/{sid}/user_message
 *      headers: { Content-Type: application/json, X-Platform: web }  credentials: include
 *      body: { content, is_visible:true, is_clarification_response:false,
 *              attached_files:[], attached_skills:[], attached_resources:[], app_context:null }
 *      -> 200 { message_id, session_name }
 *      -> 202 { message_id, queue_position, estimated_wait_minutes }  (排队)
 *      -> 402 额度耗尽 / 409 会话运行中 / 429 队列满
 *   2) POST https://api.phylo.bio/v2/agent/{sid}/start_processing?message_id={message_id}
 *      -> 200 { status }
 *   3) GET  https://api.phylo.bio/v2/agent/{sid}/streaming?source_message_id={message_id}&platform=web&queue_wait=1  (SSE)
 *      GET  https://api.phylo.bio/v2/agent/{sid}/hpc-jobs/stream?platform=web                                        (SSE)
 */
'use strict';
const fs = require('fs');

const PORT = process.argv[2] || '9333';
const SECONDS = Number(process.argv[3] || 300);
const OUT = process.argv[4] || 'D:/Bioserver/_rea_web/hpc-submit.ndjson';
const SID = process.argv[5] || 'sess_fe126540427e';
const MODE = process.argv[6] || 'dry';
const MSGFILE = process.argv[7] || '';

const API = 'https://api.phylo.bio';
const TASKURL = `https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/${SID}`;

fs.writeFileSync(OUT, '');
const t0 = Date.now();
let msgId = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function rec(o) { fs.appendFileSync(OUT, JSON.stringify(Object.assign({ t: Date.now() - t0 }, o)) + '\n'); }
const outDir = OUT.replace(/\.ndjson$/, '') + '-json';
fs.mkdirSync(outDir, { recursive: true });

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const pages = list.filter((x) => x.type === 'page');
  const target = pages.find((p) => p.url.includes('biomni.phylo.bio')) || pages[0];
  if (!target) { console.log('NO TARGET'); process.exit(2); }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const waiters = new Map();
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  console.log('CDP CONNECTED', target.url);
  function send(method, params) {
    const id = ++msgId;
    ws.send(JSON.stringify({ id, method, params: params || {} }));
    return new Promise((r) => waiters.set(id, r));
  }
  const stats = { sse: 0, v2req: 0, sseEvents: {} };
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id) { const cb = waiters.get(m.id); if (cb) { waiters.delete(m.id); cb(m); } return; }
    const p = m.params || {};
    if (m.method === 'Network.eventSourceMessageReceived') {
      stats.sse++;
      const ev2 = p.eventName || 'message';
      stats.sseEvents[ev2] = (stats.sseEvents[ev2] || 0) + 1;
      rec({ type: 'sse', event: ev2, data: String(p.data || '').slice(0, 8000) });
      console.log(`   [SSE] ${ev2}  ${String(p.data || '').slice(0, 150).replace(/\s+/g, ' ')}`);
    } else if (m.method === 'Network.requestWillBeSent') {
      const u = (p.request || {}).url || '';
      if (u.includes('/v2/')) { stats.v2req++; rec({ type: 'req', m: (p.request || {}).method, url: u }); }
    } else if (m.method === 'Network.responseReceived') {
      const u = (p.response || {}).url || '';
      if (u.includes('/v2/')) rec({ type: 'res', status: (p.response || {}).status, url: u });
    }
  };

  await send('Network.enable', { maxResourceBufferSize: 50 * 1024 * 1024, maxTotalBufferSize: 200 * 1024 * 1024 });
  await send('Page.enable');
  await send('Runtime.enable');

  // 页面内 fetch 通用器
  async function req(method, ep, body) {
    const url = API + ep;
    const opt = { method, credentials: 'include', headers: { accept: 'application/json', 'X-Platform': 'web' } };
    if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    const expr = `(async()=>{try{const r=await fetch(${JSON.stringify(url)},${JSON.stringify(opt)});
      let t=''; try{t=await r.text();}catch(e){t='';}
      return {status:r.status, body:t.slice(0,300000)};
    }catch(e){return{err:String(e)};}})()`;
    const rr = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    return (rr.result && rr.result.result && rr.result.result.value) || {};
  }
  const get = (ep) => req('GET', ep);

  // ---------- 0. 导航 + 状态 ----------
  await send('Page.navigate', { url: TASKURL });
  await sleep(9000);

  const base = `/v2/agent/${SID}`;
  const task = await get(base);
  rec({ type: 'task', status: task.status, body: (task.body || '').slice(0, 20000) });
  if (task.body) fs.writeFileSync(`${outDir}/task.json`, task.body, 'utf8');
  let st = {};
  try { st = JSON.parse(task.body || '{}'); } catch (e) {}
  console.log('session_status :', st.session_status);
  console.log('last_user_msg  :', String(st.last_user_message || '').slice(0, 200));

  console.log('\n== 预检 ==');
  const limits = await get(`${base}/hpc-limits`);
  const pipes0 = await get(`${base}/hpc-pipelines`);
  const jobs0 = await get(`${base}/hpc-jobs`);
  const queue = await get(`/v2/queue/status`);
  console.log('hpc-limits   :', (limits.body || '').slice(0, 200));
  console.log('hpc-pipelines:', (pipes0.body || '').slice(0, 200));
  console.log('hpc-jobs     :', (jobs0.body || '').slice(0, 200));
  console.log('queue/status :', (queue.body || '').slice(0, 200));
  rec({ type: 'precheck', limits: limits.body, pipes: pipes0.body, jobs: jobs0.body, queue: queue.body });

  let messageId = null;

  if (MODE === 'submit') {
    const content = MSGFILE && fs.existsSync(MSGFILE)
      ? fs.readFileSync(MSGFILE, 'utf8')
      : 'Please run nf-core/fetchngs (revision 1.13.0) on a tiny public test dataset to validate the HPC pipeline path.';
    console.log('\n== STEP1: POST /user_message ==');
    console.log('content:', content.slice(0, 300));
    const um = await req('POST', `${base}/user_message`, {
      content,
      is_visible: true,
      is_clarification_response: false,
      attached_files: [],
      attached_skills: [],
      attached_resources: [],
      app_context: null
    });
    rec({ type: 'user_message', status: um.status, body: (um.body || '').slice(0, 8000) });
    console.log('  ->', um.status, (um.body || '').slice(0, 600));
    try {
      const j = JSON.parse(um.body || '{}');
      messageId = j.message_id || null;
      console.log('  message_id =', messageId, ' queue_position =', j.queue_position);
    } catch (e) {}

    if (!messageId) {
      console.log('!! 未拿到 message_id, 中止（未启动任何作业）');
      fs.writeFileSync(OUT.replace(/\.ndjson$/, '') + '-summary.json',
        JSON.stringify({ stats, sessionId: SID, submitted: false, reason: um.body }, null, 2), 'utf8');
      try { ws.close(); } catch (e) {}
      process.exit(3);
    }

    console.log('\n== STEP2: POST /start_processing ==');
    const sp = await req('POST', `${base}/start_processing?message_id=${encodeURIComponent(messageId)}`, {});
    rec({ type: 'start_processing', messageId, status: sp.status, body: (sp.body || '').slice(0, 4000) });
    console.log('  ->', sp.status, (sp.body || '').slice(0, 400));

    console.log('\n== STEP3: 打开 SSE ==');
    const sseUrl = `${API}${base}/streaming?source_message_id=${encodeURIComponent(messageId)}&platform=web&queue_wait=1`;
    const hpcSseUrl = `${API}${base}/hpc-jobs/stream?platform=web`;
    const openExpr = `(function(){
      try{
        if(window.__reaSse){window.__reaSse.forEach(function(s){try{s.close()}catch(e){}});}
        var a=new EventSource(${JSON.stringify(sseUrl)},{withCredentials:true});
        var b=new EventSource(${JSON.stringify(hpcSseUrl)},{withCredentials:true});
        window.__reaSse=[a,b];
        window.__reaLog=[];
        ['message','thinking','thinking_delta','tool_use_start','tool_call','tool_results',
         'hpc_job_update','hpc_pipeline_update','connected','error','done'].forEach(function(n){
          [a,b].forEach(function(s){
            s.addEventListener(n,function(e){ window.__reaLog.push({ev:n,data:(e.data||'').slice(0,3000)}); });
          });
        });
        return {opened:true, a:a.url, b:b.url};
      }catch(e){return{err:String(e)};}
    })()`;
    const oe = await send('Runtime.evaluate', { expression: openExpr, returnByValue: true });
    console.log('  ', JSON.stringify((oe.result && oe.result.result && oe.result.result.value) || {}));
    rec({ type: 'sse-open', result: (oe.result && oe.result.result && oe.result.result.value) || null });
  } else {
    console.log('\n== DRY 模式: 不提交, 仅开 HPC SSE 监听 ==');
    const hpcSseUrl = `${API}${base}/hpc-jobs/stream?platform=web`;
    const openExpr = `(function(){try{var b=new EventSource(${JSON.stringify(hpcSseUrl)},{withCredentials:true});window.__reaSse=[b];return{opened:true,url:b.url};}catch(e){return{err:String(e)};}})()`;
    const oe = await send('Runtime.evaluate', { expression: openExpr, returnByValue: true });
    console.log('  ', JSON.stringify((oe.result && oe.result.result && oe.result.result.value) || {}));
  }

  // ---------- 轮询 + 追流水线 ----------
  console.log('\n== 监听 ' + SECONDS + 's ==');
  const seenPipes = new Set();
  const deadline = Date.now() + SECONDS * 1000;
  let tick = 0;
  while (Date.now() < deadline) {
    tick++;
    console.log(`-- tick ${tick}  sse=${stats.sse}  v2req=${stats.v2req}  events=${JSON.stringify(stats.sseEvents)}`);
    for (const [label, ep] of [
      ['hpc-pipelines', `${base}/hpc-pipelines`],
      ['hpc-jobs', `${base}/hpc-jobs`],
      ['background-processes', `${base}/background-processes`],
      ['hpc-limits', `${base}/hpc-limits`]
    ]) {
      let r;
      try { r = await get(ep); } catch (e) { console.log('   ' + label + ' ERR ' + e); continue; }
      if (!r || r.status === undefined) continue;
      rec({ type: 'poll', label, status: r.status, body: r.body });
      const body = r.body || '';
      console.log(`   ${label.padEnd(20)} ${String(r.status).padEnd(4)} ${body.slice(0, 160).replace(/\s+/g, ' ')}`);
      if (body && body !== '[]' && body !== 'null') fs.writeFileSync(`${outDir}/${label}.json`, body, 'utf8');
      if (label === 'hpc-pipelines' && r.status === 200) {
        try {
          const arr = JSON.parse(body);
          if (Array.isArray(arr)) {
            for (const p of arr) {
              const pid = p.pipeline_id || p.id || p.run_id;
              if (!pid || seenPipes.has(pid)) continue;
              seenPipes.add(pid);
              console.log('   !! pipeline:', pid, p.pipelineUrl || p.pipeline_url || '', p.status || '');
              for (const [l2, e2] of [
                ['info', `${base}/hpc-pipelines/${pid}/info`],
                ['dag', `${base}/hpc-pipelines/${pid}/dag`],
                ['tasks', `${base}/hpc-pipelines/${pid}/tasks`],
                ['reports', `${base}/hpc-pipelines/${pid}/reports`],
                ['logs', `${base}/hpc-pipelines/${pid}/logs?tail=300`]
              ]) {
                const r2 = await get(e2);
                rec({ type: 'pipeline', label: l2, pid, status: r2.status, body: r2.body });
                if (r2.body) fs.writeFileSync(`${outDir}/pipe_${pid}_${l2}.json`, r2.body, 'utf8');
                console.log(`      ${l2.padEnd(8)} ${r2.status} ${(r2.body || '').length}B`);
              }
            }
          }
        } catch (e) { /* not json */ }
      }
    }
    if (tick % 2 === 1) {
      try {
        const msgs = await get(`${base}/messages?limit=200`);
        if (msgs && msgs.body) {
          fs.writeFileSync(`${outDir}/messages-latest.json`, msgs.body, 'utf8');
          rec({ type: 'messages-poll', status: msgs.status, len: msgs.body.length });
          console.log('   messages              ' + msgs.status + ' ' + msgs.body.length + 'B');
        }
      } catch (e) { console.log('   messages ERR ' + e); }
    }
    await sleep(15000);
  }

  fs.writeFileSync(OUT.replace(/\.ndjson$/, '') + '-summary.json',
    JSON.stringify({ stats, sessionId: SID, mode: MODE, messageId, submitted: MODE === 'submit', pipelines: [...seenPipes], outDir }, null, 2), 'utf8');
  console.log('\nDONE', JSON.stringify(stats), 'pipelines=', [...seenPipes]);
  try { ws.close(); } catch (e) {}
  process.exit(0);
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
