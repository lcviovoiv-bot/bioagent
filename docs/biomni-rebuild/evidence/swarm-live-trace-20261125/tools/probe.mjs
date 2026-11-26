// Generic CDP probe: load a URL, record every request, save API JSON bodies, DOM, screenshot.
// Usage: node probe.mjs <url> <outDir> [waitMs]
import fs from 'node:fs';
import path from 'node:path';

const url = process.argv[2];
const outDir = process.argv[3];
const waitMs = Number(process.argv[4] || 15000);
const PORT = 9333;

fs.mkdirSync(outDir, { recursive: true });
const slug = (url.split('/').pop() || 'root').replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 60);
const apiDir = path.join(outDir, 'api');
fs.mkdirSync(apiDir, { recursive: true });

const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
const ws = new WebSocket(t.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const requests = new Map();   // requestId -> {method,url,type,status,mime,size}
const bodies = [];

function send(method, params = {}, sessionId) {
  const msgId = ++id;
  return new Promise((res, rej) => {
    pending.set(msgId, { res, rej });
    ws.send(JSON.stringify({ id: msgId, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}

await new Promise(r => ws.addEventListener('open', r, { once: true }));

ws.addEventListener('message', async ev => {
  let m; try { m = JSON.parse(ev.data); } catch { return; }
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id); pending.delete(m.id);
    m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result);
    return;
  }
  if (m.method === 'Network.requestWillBeSent') {
    const r = m.params.request;
    requests.set(m.params.requestId, {
      method: r.method, url: r.url, type: m.params.type,
      postData: r.postData ? r.postData.slice(0, 4000) : undefined,
      ts: m.params.timestamp,
    });
  }
  if (m.method === 'Network.responseReceived') {
    const rec = requests.get(m.params.requestId);
    if (rec) { rec.status = m.params.response.status; rec.mime = m.params.response.mimeType; }
  }
  if (m.method === 'Network.loadingFinished') {
    const rec = requests.get(m.params.requestId);
    if (rec) {
      rec.size = m.params.encodedDataLength;
      const isJson = /json/.test(rec.mime || '') || /\/v[12]\//.test(rec.url);
      if (isJson && rec.url.includes('api.phylo.bio') && rec.status && rec.status < 400) {
        try {
          const b = await send('Network.getResponseBody', { requestId: m.params.requestId });
          const body = b.base64Encoded ? Buffer.from(b.body, 'base64').toString('utf8') : b.body;
          bodies.push({ url: rec.url, method: rec.method, status: rec.status, body });
        } catch { /* body evicted */ }
      }
    }
  }
});

await send('Network.enable', { maxTotalBufferSize: 200 * 1024 * 1024, maxResourceBufferSize: 50 * 1024 * 1024 });
await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url });
await new Promise(r => setTimeout(r, waitMs));

// scroll to trigger lazy content
await send('Runtime.evaluate', {
  expression: `(async()=>{for(let y=0;y<document.body.scrollHeight;y+=600){window.scrollTo(0,y);await new Promise(r=>setTimeout(r,120));}window.scrollTo(0,0);})()`,
  awaitPromise: true,
});
await new Promise(r => setTimeout(r, 4000));

const dom = await send('Runtime.evaluate', {
  expression: `JSON.stringify({url:location.href,title:document.title,text:document.body.innerText.slice(0,40000),html:document.documentElement.outerHTML.length})`,
  returnByValue: true,
});
const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });

fs.writeFileSync(path.join(outDir, `${slug}.dom.json`), dom.result.value);
fs.writeFileSync(path.join(outDir, `${slug}.png`), Buffer.from(shot.data, 'base64'));
fs.writeFileSync(path.join(outDir, `${slug}.requests.json`), JSON.stringify([...requests.values()], null, 1));
bodies.forEach((b, i) => {
  const name = `${slug}.${String(i).padStart(2, '0')}.json`;
  fs.writeFileSync(path.join(apiDir, name), JSON.stringify(b, null, 1));
});
const summary = [...requests.values()]
  .filter(r => r.url.includes('api.phylo.bio') || r.type === 'Fetch' || r.type === 'XHR')
  .map(r => `${r.status ?? '-'} ${r.method} ${r.url.slice(0, 160)} (${r.size ?? 0}b)`);
console.log(summary.join('\n'));
console.log(`\n[bodies] ${bodies.length} saved to ${apiDir}`);
ws.close();
await fetch(`http://127.0.0.1:${PORT}/json/close/${t.id}`);
