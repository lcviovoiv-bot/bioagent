/**
 * sse_capture.js —— 零依赖 CDP 抓包（Node 22 内置 WebSocket）
 *
 * 用法: node sse_capture.js <port> <seconds> <out.ndjson> [originFilter]
 *   node sse_capture.js 9333 150 D:/Bioserver/_rea_web/sse-capture.ndjson biomni.phylo.bio
 *
 * 抓取内容:
 *   - Network.requestWillBeSent / responseReceived / dataReceived / loadingFinished / loadingFailed
 *   - Network.eventSourceMessageReceived  <-- SSE 事件原始负载（agent 执行流就在这里）
 *   - Network.webSocketFrameSent / webSocketFrameReceived
 *   - Runtime.consoleAPICalled / exceptionThrown / Page.frameNavigated
 *   - 每 8s 一次 DOM 快照（message 数量 + 最后几条文本）
 *   - 结束后对已完成的 /v2/ JSON 请求调用 Network.getResponseBody 取响应体
 */
'use strict';
const fs = require('fs');

const PORT = process.argv[2] || '9333';
const SECONDS = Number(process.argv[3] || 150);
const OUT = process.argv[4] || 'D:/Bioserver/_rea_web/sse-capture.ndjson';
const FILTER = process.argv[5] || 'biomni.phylo.bio';

fs.writeFileSync(OUT, '');
const t0 = Date.now();
let msgId = 0;

function rec(type, payload) {
  const line = JSON.stringify(Object.assign({ t: Date.now() - t0, type }, payload));
  fs.appendFileSync(OUT, line + '\n');
}

const SNAP_EXPR = `(() => {
  try {
    const sel = '[data-message-id],[data-testid*="message"],[data-role="message"],article';
    const arts = Array.from(document.querySelectorAll(sel));
    const txt = document.body ? document.body.innerText : '';
    return {
      url: location.href,
      title: document.title,
      msgNodes: arts.length,
      bodyLen: txt.length,
      tail: arts.slice(-4).map(a => (a.innerText || '').slice(0, 800)),
      bodyTail: txt.slice(-1500)
    };
  } catch (e) { return { err: String(e) }; }
})()`;

async function main() {
  const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  const list = await r.json();
  const pages = list.filter((x) => x.type === 'page');
  rec('targets', { pages: pages.map((p) => ({ id: p.id, url: p.url, title: p.title })) });

  const target =
    pages.find((p) => p.url.includes(FILTER) && !p.url.includes('signin')) ||
    pages.find((p) => p.url.includes(FILTER)) ||
    pages[0];
  if (!target) {
    console.log('NO PAGE TARGET');
    process.exit(2);
  }
  console.log('TARGET', target.id, target.url);

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const reqs = new Map();
  const waiters = new Map();
  const stats = { req: 0, res: 0, sse: 0, wsSent: 0, wsRecv: 0, console: 0, exc: 0, snap: 0 };
  const sseByReq = new Map();

  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });
  console.log('CDP CONNECTED');

  function send(method, params) {
    const id = ++msgId;
    ws.send(JSON.stringify({ id, method, params: params || {} }));
    return new Promise((resolve) => waiters.set(id, resolve));
  }

  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id) {
      const cb = waiters.get(m.id);
      if (cb) {
        waiters.delete(m.id);
        cb(m);
      }
      return;
    }
    handle(m.method, m.params);
  };

  function handle(method, p) {
    switch (method) {
      case 'Network.requestWillBeSent': {
        const rq = p.request || {};
        reqs.set(p.requestId, {
          url: rq.url,
          method: rq.method,
          type: p.type,
          postData: rq.postData,
          initiator: p.initiator
        });
        stats.req++;
        rec('req', {
          requestId: p.requestId,
          url: rq.url,
          method: rq.method,
          type: p.type,
          postData: rq.postData
        });
        break;
      }
      case 'Network.responseReceived': {
        const known = reqs.get(p.requestId) || {};
        const rp = p.response || {};
        stats.res++;
        rec('res', {
          requestId: p.requestId,
          url: rp.url,
          status: rp.status,
          mime: rp.mimeType,
          type: p.type,
          method: known.method
        });
        break;
      }
      case 'Network.dataReceived':
        rec('data', { requestId: p.requestId, len: p.dataLength });
        break;
      case 'Network.loadingFinished':
        rec('fin', { requestId: p.requestId, encoded: p.encodedDataLength });
        break;
      case 'Network.loadingFailed':
        rec('fail', { requestId: p.requestId, error: p.errorText, canceled: p.canceled });
        break;
      case 'Network.eventSourceMessageReceived': {
        stats.sse++;
        const arr = sseByReq.get(p.requestId) || [];
        arr.push(p.data);
        sseByReq.set(p.requestId, arr);
        rec('sse', { requestId: p.requestId, event: p.eventName, data: p.data });
        break;
      }
      case 'Network.webSocketCreated':
        rec('wsCreate', { requestId: p.requestId, url: p.url });
        break;
      case 'Network.webSocketFrameSent':
        stats.wsSent++;
        rec('wsSent', { requestId: p.requestId, payload: String((p.response || {}).payloadData).slice(0, 4000) });
        break;
      case 'Network.webSocketFrameReceived':
        stats.wsRecv++;
        rec('wsRecv', { requestId: p.requestId, payload: String((p.response || {}).payloadData).slice(0, 8000) });
        break;
      case 'Network.webSocketClosed':
        rec('wsClosed', { requestId: p.requestId });
        break;
      case 'Runtime.consoleAPICalled':
        stats.console++;
        rec('console', {
          level: p.type,
          text: (p.args || []).map((a) => (a.value !== undefined ? a.value : a.description || a.type)).join(' ')
        });
        break;
      case 'Runtime.exceptionThrown': {
        stats.exc++;
        const d = p.exceptionDetails || {};
        rec('exception', {
          text: d.text,
          desc: d.exception && d.exception.description ? String(d.exception.description).slice(0, 1200) : undefined
        });
        break;
      }
      case 'Page.frameNavigated':
        if (p.frame && !p.frame.parentId) rec('nav', { url: p.frame.url });
        break;
      default:
        break;
    }
  }

  await send('Network.enable', {
    maxResourceBufferSize: 50 * 1024 * 1024,
    maxTotalBufferSize: 200 * 1024 * 1024
  });
  await send('Page.enable');
  await send('Runtime.enable');
  console.log('CDP DOMAINS ENABLED — capturing', SECONDS, 's');

  // DOM 快照定时器
  const snapTimer = setInterval(async () => {
    try {
      const rr = await send('Runtime.evaluate', {
        expression: SNAP_EXPR,
        returnByValue: true,
        awaitPromise: false
      });
      const val = rr.result && rr.result.result && rr.result.result.value;
      if (val) {
        stats.snap++;
        rec('snap', val);
      }
    } catch (e) {
      /* ignore */
    }
  }, 8000);

  await new Promise((r) => setTimeout(r, SECONDS * 1000));
  clearInterval(snapTimer);

  // 抓已完成 /v2/ JSON 请求的响应体
  const bodies = [];
  for (const [rid, meta] of reqs.entries()) {
    if (!meta.url || !meta.url.includes('/v2/')) continue;
    try {
      const rr = await send('Network.getResponseBody', { requestId: rid });
      const b = rr.result || rr;
      const body = b.body || (b.result && b.result.body);
      if (body) bodies.push({ requestId: rid, url: meta.url, method: meta.method, body: String(body).slice(0, 500000) });
    } catch (e) {
      /* SSE / 未完成请求会失败，忽略 */
    }
  }
  rec('bodies', { count: bodies.length, items: bodies });

  // SSE 汇总
  const sseSummary = [];
  for (const [rid, arr] of sseByReq.entries()) {
    sseSummary.push({ requestId: rid, url: (reqs.get(rid) || {}).url, events: arr.length, bytes: arr.join('').length });
  }
  rec('sseSummary', { streams: sseSummary });

  const summary = {
    port: PORT,
    seconds: SECONDS,
    target: { id: target.id, url: target.url },
    stats,
    sseStreams: sseSummary,
    apiCalls: Array.from(reqs.values())
      .filter((x) => x.url && x.url.includes('/v2/'))
      .map((x) => `${x.method} ${x.url.replace(/https?:\/\/[^/]+/, '')}`),
    out: OUT
  };
  fs.writeFileSync(
    OUT.replace(/\.ndjson$/, '') + '-summary.json',
    JSON.stringify(summary, null, 2),
    'utf8'
  );
  console.log('DONE');
  console.log(JSON.stringify(summary.stats));
  console.log('SSE streams:', JSON.stringify(sseSummary));
  console.log('API calls:', summary.apiCalls.length);
  summary.apiCalls.slice(0, 60).forEach((x) => console.log('  ', x));
  try {
    ws.close();
  } catch (e) {}
  process.exit(0);
}

main().catch((e) => {
  console.error('FATAL', e);
  process.exit(1);
});
