/**
 * probe_pages.js —— CDP 只读导航探针
 *
 * 用法: node probe_pages.js <port> <out.ndjson> <waitMsPerPage>
 *
 * 依次 navigate 到一批已登录页面，每页等待若干秒后抓：
 *   - 全量网络事件 (requestWillBeSent / responseReceived / eventSourceMessageReceived / ...)
 *   - DOM 快照 (url, title, 正文 innerText)
 *   - console
 * 结束后对 /v2/ 请求取响应体。
 *
 * 注意: 只读导航, 不点击任何按钮, 不会触发任何付费/启动动作。
 */
'use strict';
const fs = require('fs');

const PORT = process.argv[2] || '9333';
const OUT = process.argv[3] || 'D:/Bioserver/_rea_web/probe-pages.ndjson';
const WAIT = Number(process.argv[4] || 7000);

fs.writeFileSync(OUT, '');
const t0 = Date.now();
let msgId = 0;

function rec(type, payload) {
  fs.appendFileSync(OUT, JSON.stringify(Object.assign({ t: Date.now() - t0, type }, payload)) + '\n');
}

const PAGES = [
  ['pipelines', 'https://biomni.phylo.bio/pipelines'],
  ['skills', 'https://biomni.phylo.bio/skills'],
  ['settings-billing', 'https://biomni.phylo.bio/settings?section=billing'],
  ['settings-connectors', 'https://biomni.phylo.bio/settings?section=connectors'],
  ['settings-integrations', 'https://biomni.phylo.bio/settings?section=integrations'],
  ['settings-capabilities', 'https://biomni.phylo.bio/settings?section=capabilities'],
  ['admin-capabilities', 'https://biomni.phylo.bio/admin/capabilities'],
  ['admin-model-routing', 'https://biomni.phylo.bio/admin/model-routing'],
  ['admin-queue', 'https://biomni.phylo.bio/admin/queue'],
  ['admin-skills', 'https://biomni.phylo.bio/admin/skills'],
  ['tasks', 'https://biomni.phylo.bio/tasks']
];

const SNAP = `(() => {
  try {
    const t = document.body ? document.body.innerText : '';
    return { url: location.href, title: document.title, len: t.length, text: t.slice(0, 6000) };
  } catch (e) { return { err: String(e) }; }
})()`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const pages = list.filter((x) => x.type === 'page');
  rec('targets', { pages: pages.map((p) => ({ id: p.id, url: p.url })) });
  const target = pages.find((p) => p.url.includes('biomni.phylo.bio')) || pages[0];
  if (!target) { console.log('NO TARGET'); process.exit(2); }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const reqs = new Map();
  const waiters = new Map();
  const stats = { req: 0, res: 0, sse: 0, console: 0 };

  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  console.log('CDP CONNECTED');

  function send(method, params) {
    const id = ++msgId;
    ws.send(JSON.stringify({ id, method, params: params || {} }));
    return new Promise((resolve) => waiters.set(id, resolve));
  }

  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id) { const cb = waiters.get(m.id); if (cb) { waiters.delete(m.id); cb(m); } return; }
    const p = m.params || {};
    switch (m.method) {
      case 'Network.requestWillBeSent': {
        const rq = p.request || {};
        reqs.set(p.requestId, { url: rq.url, method: rq.method, postData: rq.postData });
        stats.req++;
        rec('req', { requestId: p.requestId, url: rq.url, method: rq.method, postData: rq.postData });
        break;
      }
      case 'Network.responseReceived':
        stats.res++;
        rec('res', { requestId: p.requestId, url: (p.response || {}).url, status: (p.response || {}).status, mime: (p.response || {}).mimeType });
        break;
      case 'Network.eventSourceMessageReceived':
        stats.sse++;
        rec('sse', { requestId: p.requestId, event: p.eventName, data: (p.data || '').slice(0, 3000) });
        break;
      case 'Network.loadingFailed':
        rec('fail', { requestId: p.requestId, error: p.errorText });
        break;
      case 'Runtime.consoleAPICalled':
        stats.console++;
        rec('console', { level: p.type, text: (p.args || []).map((a) => a.value !== undefined ? a.value : a.description || a.type).join(' ').slice(0, 500) });
        break;
      case 'Page.frameNavigated':
        if (p.frame && !p.frame.parentId) rec('nav', { url: p.frame.url });
        break;
      default: break;
    }
  };

  await send('Network.enable', { maxResourceBufferSize: 50 * 1024 * 1024, maxTotalBufferSize: 200 * 1024 * 1024 });
  await send('Page.enable');
  await send('Runtime.enable');
  console.log('ENABLED');

  for (const [label, url] of PAGES) {
    console.log('-> ' + label + '  ' + url);
    rec('goto', { label, url });
    await send('Page.navigate', { url });
    await sleep(WAIT);
    const rr = await send('Runtime.evaluate', { expression: SNAP, returnByValue: true });
    const val = (rr.result && rr.result.result && rr.result.result.value) || {};
    rec('snap', Object.assign({ label }, val));
    console.log('   [' + label + '] ' + (val.url || '').slice(0, 90) + '  textLen=' + (val.len || 0));
  }

  // 取 /v2/ 响应体
  const bodies = [];
  for (const [rid, meta] of reqs.entries()) {
    if (!meta.url || !meta.url.includes('/v2/')) continue;
    try {
      const rr = await send('Network.getResponseBody', { requestId: rid });
      const body = rr.result && rr.result.body;
      if (body) bodies.push({ url: meta.url, method: meta.method, body: String(body).slice(0, 300000) });
    } catch (e) { /* ignore */ }
  }
  rec('bodies', { count: bodies.length, items: bodies });

  fs.writeFileSync(OUT.replace(/\.ndjson$/, '') + '-summary.json', JSON.stringify({ stats, pages: PAGES.map((p) => p[0]) }, null, 2), 'utf8');
  console.log('DONE', JSON.stringify(stats), 'bodies=', bodies.length);
  try { ws.close(); } catch (e) {}
  process.exit(0);
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
