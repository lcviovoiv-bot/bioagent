/**
 * api_pull.js —— 在已登录页面上下文里 fetch 一批只读 GET 端点并落盘
 *
 * 用法: node api_pull.js <port> <out.ndjson>
 *
 * 只用 GET, 不做任何写操作。利用页面自身的 cookie（含 WorkOS 会话）访问 api.phylo.bio。
 */
'use strict';
const fs = require('fs');

const PORT = process.argv[2] || '9333';
const OUT = process.argv[3] || 'D:/Bioserver/_rea_web/api-pull.ndjson';
fs.writeFileSync(OUT, '');
let msgId = 0;
const t0 = Date.now();
function rec(o) { fs.appendFileSync(OUT, JSON.stringify(Object.assign({ t: Date.now() - t0 }, o)) + '\n'); }

const EP = [
  // ---- HPC / 流水线 ----
  '/v2/pipelines/catalog',
  '/v2/agent/sess_fe126540427e/hpc-jobs',
  '/v2/agent/sess_fe126540427e/hpc-limits',
  '/v2/agent/sess_fe126540427e/hpc-pipelines',
  '/v2/agent/sess_fe126540427e/hpc-pipelines/pipe_unknown/reports',
  '/v2/agent/sess_fe126540427e/hpc-pipelines/pipe_unknown/dag',
  '/v2/agent/sess_fe126540427e/hpc-pipelines/pipe_unknown/lineage/outputs?process=*',
  // ---- 其它 ----
  '/v2/capabilities',
  '/v2/billing/balance',
  '/v2/billing/prepaid-credits',
  '/v2/billing/subscription',
  '/v2/billing/billing-details',
  '/v2/billing/payment-method',
  '/v2/mcp/servers',
  '/v2/users/me/external-api-keys',
  '/v2/integrations/buckets',
  '/v2/apps/available',
  '/v2/queue/status',
  '/v2/organizations',
  '/v2/agent/model-profiles?existing_session=true',
  '/v2/notifications',
  '/v2/flags',
  '/v2/agent/sess_fe126540427e/hpc-limits',
  '/v2/agent/sess_fe126540427e/hpc-pipelines',
  '/v2/agent/sess_fe126540427e/machines',
  '/v2/agent/sess_fe126540427e/gpu-sandboxes',
  '/v2/agent/sess_fe126540427e/background-processes',
  '/v2/agent/sess_fe126540427e/machine-packages',
  '/v2/know-how/all-skills?include_user=true'
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const pages = list.filter((x) => x.type === 'page');
  const target = pages.find((p) => p.url.includes('biomni.phylo.bio')) || pages[0];
  if (!target) { console.log('NO TARGET'); process.exit(2); }
  console.log('TARGET', target.url);

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const waiters = new Map();
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id) { const cb = waiters.get(m.id); if (cb) { waiters.delete(m.id); cb(m); } }
  };
  function send(method, params) {
    const id = ++msgId;
    ws.send(JSON.stringify({ id, method, params: params || {} }));
    return new Promise((r) => waiters.set(id, r));
  }
  await send('Runtime.enable');
  await send('Page.enable');

  const outDir = OUT.replace(/\.ndjson$/, '') + '-json';
  fs.mkdirSync(outDir, { recursive: true });

  for (const ep of EP) {
    const url = 'https://api.phylo.bio' + ep;
    const expr = `(async () => {
      try {
        const r = await fetch(${JSON.stringify(url)}, { credentials: 'include', headers: { accept: 'application/json' } });
        const t = await r.text();
        return { status: r.status, ct: r.headers.get('content-type'), body: t.slice(0, 400000) };
      } catch (e) { return { err: String(e) }; }
    })()`;
    const rr = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    const v = (rr.result && rr.result.result && rr.result.result.value) || {};
    const st = v.status || 'ERR';
    const len = (v.body || '').length;
    console.log('  ' + ep.slice(0, 58).padEnd(58) + ' ' + String(st).padEnd(4) + ' ' + len + (v.err ? '  ERR=' + v.err : ''));
    rec({ ep, status: st, len, ct: v.ct, err: v.err, body: v.body });
    if (v.body) {
      const fn = ep.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 80) + '.json';
      fs.writeFileSync(outDir + '/' + fn, v.body, 'utf8');
    }
    await sleep(300);
  }

  // ================= 阶段 2: 流水线页面深度抓取 =================
  console.log('\n== 阶段2: /pipelines 页面 ==');
  await send('Network.enable', { maxResourceBufferSize: 50 * 1024 * 1024, maxTotalBufferSize: 200 * 1024 * 1024 });
  ws.onmessage2 = null;
  const netEvents = [];
  const prevHandler = ws.onmessage;
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id) { const cb = waiters.get(m.id); if (cb) { waiters.delete(m.id); cb(m); } return; }
    const p = m.params || {};
    if (m.method === 'Network.requestWillBeSent') {
      const u = (p.request || {}).url || '';
      if (u.includes('/v2/')) netEvents.push('REQ  ' + ((p.request || {}).method) + ' ' + u.replace('https://api.phylo.bio', ''));
    } else if (m.method === 'Network.responseReceived') {
      const u = (p.response || {}).url || '';
      if (u.includes('/v2/')) netEvents.push('RES  ' + ((p.response || {}).status) + ' ' + u.replace('https://api.phylo.bio', ''));
    } else if (m.method === 'Network.eventSourceMessageReceived') {
      rec({ type: 'sse', event: p.eventName, data: String(p.data || '').slice(0, 3000) });
    }
    if (prevHandler) { /* already replaced */ }
  };

  const SNAP = `(() => { try { const t = document.body ? document.body.innerText : '';
      return { url: location.href, len: t.length, text: t.slice(0, 12000) }; } catch(e){ return {err:String(e)}; } })()`;

  async function go(url, waitMs, label) {
    console.log('  -> ' + label + '  ' + url);
    await send('Page.navigate', { url });
    await sleep(waitMs);
    const rr = await send('Runtime.evaluate', { expression: SNAP, returnByValue: true });
    const v = (rr.result && rr.result.result && rr.result.result.value) || {};
    rec({ type: 'snap', label, url: v.url, len: v.len, text: v.text });
    console.log('     [' + label + '] ' + String(v.url || '').slice(0, 80) + '  len=' + (v.len || 0));
    return v;
  }

  await go('https://biomni.phylo.bio/pipelines', 9000, 'pipelines-hub');

  // 点开 rnaseq 流水线（只读：只看详情/拓扑，不点"运行此流水线"）
  const CLICK = `(() => {
    const want = ['rnaseq','sarek','chipseq','fetchngs'];
    const els = Array.from(document.querySelectorAll('a,button,[role="button"],[data-testid]'));
    for (const w of want) {
      for (const e of els) {
        const t = (e.innerText || e.textContent || '').trim();
        if (t === w || t.toLowerCase().startsWith(w)) {
          const r = e.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) { e.click(); return { clicked: w, text: t.slice(0,80) }; }
        }
      }
    }
    return { clicked: null };
  })()`;
  const cr = await send('Runtime.evaluate', { expression: CLICK, returnByValue: true });
  console.log('  click:', JSON.stringify((cr.result && cr.result.result && cr.result.result.value) || {}));
  await sleep(8000);
  await send('Runtime.evaluate', { expression: SNAP, returnByValue: true }).then((rr) => {
    const v = (rr.result && rr.result.result && rr.result.result.value) || {};
    rec({ type: 'snap', label: 'pipeline-detail', url: v.url, len: v.len, text: v.text });
    console.log('     [pipeline-detail] ' + String(v.url || '').slice(0, 80) + '  len=' + (v.len || 0));
  });

  rec({ type: 'net', lines: netEvents });
  console.log('\n== /v2/ 请求(阶段2) ==');
  netEvents.slice(0, 80).forEach((x) => console.log('   ' + x.slice(0, 130)));

  console.log('DONE ->', outDir);
  try { ws.close(); } catch (e) {}
  process.exit(0);
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
