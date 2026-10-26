/**
 * hpc_watch.js —— HPC 作业实时监视器（SSE + 端点轮询 双通道）
 *
 * 用法: node hpc_watch.js <port> <seconds> <out.ndjson>
 *
 * 1) CDP 抓取全部 SSE 帧 + /v2/ 网络事件
 * 2) 每 15s 在页面上下文 fetch: hpc-pipelines / hpc-jobs / gpu-sandboxes / machines /
 *    hpc-limits / messages
 * 3) 一旦发现 hpc-pipelines 非空, 自动追 dag / reports / lineage/outputs
 */
'use strict';
const fs = require('fs');

const PORT = process.argv[2] || '9333';
const SECONDS = Number(process.argv[3] || 270);
const OUT = process.argv[4] || 'D:/Bioserver/_rea_web/hpc-watch.ndjson';
const TASKURL = process.argv[5] || 'https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/sess_fe126540427e';
const SID_FALLBACK = (TASKURL.match(/sess_[a-f0-9]+/) || [null])[0];

fs.writeFileSync(OUT, '');
const t0 = Date.now();
let msgId = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function rec(o) { fs.appendFileSync(OUT, JSON.stringify(Object.assign({ t: Date.now() - t0 }, o)) + '\n'); }

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const pages = list.filter((x) => x.type === 'page');
  rec({ type: 'targets', pages: pages.map((p) => ({ id: p.id, url: p.url })) });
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
  const stats = { sse: 0, v2req: 0 };
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id) { const cb = waiters.get(m.id); if (cb) { waiters.delete(m.id); cb(m); } return; }
    const p = m.params || {};
    if (m.method === 'Network.eventSourceMessageReceived') {
      stats.sse++;
      rec({ type: 'sse', event: p.eventName, data: String(p.data || '').slice(0, 4000) });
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
  console.log('ENABLED — watching', SECONDS, 's');

  async function get(ep, slice) {
    const url = 'https://api.phylo.bio' + ep;
    const expr = `(async()=>{try{const r=await fetch(${JSON.stringify(url)},{credentials:'include'});const t=await r.text();return{status:r.status,body:t.slice(0,${slice || 200000})};}catch(e){return{err:String(e)};}})()`;
    const rr = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    return (rr.result && rr.result.result && rr.result.result.value) || {};
  }

  // 导航到任务页
  await send('Page.navigate', { url: TASKURL });
  await sleep(10000);

  let sessionId = SID_FALLBACK;
  const seenPipes = new Set();
  const outDir = OUT.replace(/\.ndjson$/, '') + '-json';
  fs.mkdirSync(outDir, { recursive: true });

  const deadline = Date.now() + SECONDS * 1000;
  let tick = 0;
  while (Date.now() < deadline) {
    tick++;
    // 发现 session id
    if (!sessionId) {
      const rr = await send('Runtime.evaluate', { expression: 'location.href', returnByValue: true });
      const href = (rr.result && rr.result.result && rr.result.result.value) || '';
      const m = href.match(/sess_[a-f0-9]+/);
      if (m) { sessionId = m[0]; console.log('  session detected:', sessionId); }
    }
    console.log(`-- tick ${tick}  sse=${stats.sse}  v2req=${stats.v2req}  sid=${sessionId}`);

    if (sessionId) {
      const base = `/v2/agent/${sessionId}`;
      for (const [label, ep] of [
        ['hpc-pipelines', `${base}/hpc-pipelines`],
        ['hpc-jobs', `${base}/hpc-jobs`],
        ['gpu-sandboxes', `${base}/gpu-sandboxes`],
        ['machines', `${base}/machines`],
        ['background-processes', `${base}/background-processes`],
        ['hpc-limits', `${base}/hpc-limits`]
      ]) {
        let r;
        try { r = await get(ep); } catch (e) { console.log('   ' + label + ' ERR ' + e); continue; }
        if (!r || r.status === undefined) { console.log('   ' + label + ' no-response'); continue; }
        rec({ type: 'poll', label, status: r.status, body: r.body });
        const body = r.body || '';
        const short = body.length > 160 ? body.slice(0, 160) : body;
        console.log(`   ${label.padEnd(14)} ${String(r.status).padEnd(4)} ${short.replace(/\s+/g, ' ')}`);
        if (body && body !== '[]' && body !== 'null') {
          fs.writeFileSync(`${outDir}/${label}.json`, body, 'utf8');
        }
        // 发现流水线 -> 追 dag / reports / lineage
        if (label === 'hpc-pipelines' && r.status === 200) {
          try {
            const arr = JSON.parse(body);
            if (Array.isArray(arr)) {
              for (const p of arr) {
                const pid = p.pipeline_id || p.id || p.run_id;
                if (!pid || seenPipes.has(pid)) continue;
                seenPipes.add(pid);
                console.log('   !! pipeline found:', pid);
                for (const [l2, e2] of [
                  ['dag', `${base}/hpc-pipelines/${pid}/dag`],
                  ['reports', `${base}/hpc-pipelines/${pid}/reports`],
                  ['lineage-outputs', `${base}/hpc-pipelines/${pid}/lineage/outputs?process=`]
                ]) {
                  const r2 = await get(e2);
                  rec({ type: 'pipeline', label: l2, pid, status: r2.status, body: r2.body });
                  if (r2.body) fs.writeFileSync(`${outDir}/pipe_${pid}_${l2}.json`, r2.body, 'utf8');
                  console.log(`      ${l2}: ${r2.status} ${(r2.body || '').length}B`);
                }
              }
            }
          } catch (e) { /* not json */ }
        }
      }
      // 消息流（看 agent 在做什么）—— 每 2 个 tick 一次
      if (tick % 2 === 1) {
        try {
          const msgs = await get(`${base}/messages?limit=200`, 250000);
          if (msgs && msgs.body) {
            fs.writeFileSync(`${outDir}/messages-latest.json`, msgs.body, 'utf8');
            rec({ type: 'messages-poll', status: msgs.status, len: msgs.body.length });
            console.log('   messages      ' + msgs.status + ' ' + msgs.body.length + 'B');
          }
        } catch (e) { console.log('   messages ERR ' + e); }
      }
    }
    await sleep(15000);
  }

  fs.writeFileSync(OUT.replace(/\.ndjson$/, '') + '-summary.json',
    JSON.stringify({ stats, sessionId, pipelines: [...seenPipes], outDir }, null, 2), 'utf8');
  console.log('DONE', JSON.stringify(stats), 'pipelines=', [...seenPipes]);
  try { ws.close(); } catch (e) {}
  process.exit(0);
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
