// 隔离匿名 context 探针：不动主 context 的登录 cookie
// 用法: node anon.mjs <url> [outfile]
// 输出: {url, title, status, chars, head, ctrls, ts}
const PORT = Number(process.env.CDP_PORT || 9333);
const fs = await import('node:fs');
const url = process.argv[2];
const out = process.argv[3] || null;
const waitMs = Number(process.env.WAIT_MS || 7000);
if (!url) { console.error('usage: node anon.mjs <url> [out.json]'); process.exit(1); }

const ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
const ws = new WebSocket(ver.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const events = [];
const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
  const i = ++id;
  pending.set(i, { res, rej });
  ws.send(JSON.stringify(sessionId ? { id: i, method, params, sessionId } : { id: i, method, params }));
});
await new Promise(r => ws.addEventListener('open', r, { once: true }));
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id); pending.delete(m.id);
    m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result);
  } else if (m.method === 'Network.responseReceived') {
    events.push({ t: 'res', status: m.params.response.status, url: m.params.response.url, mime: m.params.response.mimeType });
  }
});
const sleep = ms => new Promise(r => setTimeout(r, ms));

const ctx = await send('Target.createBrowserContext', { disposeOnDetach: true });
const browserContextId = ctx.browserContextId;
const tgt = await send('Target.createTarget', { url: 'about:blank', browserContextId });
const att = await send('Target.attachToTarget', { targetId: tgt.targetId, flatten: true });
const sessionId = att.sessionId;
const s = (method, params) => send(method, params, sessionId);

await s('Page.enable');
await s('Network.enable');
await s('Runtime.enable');
await s('Page.navigate', { url });
await sleep(waitMs);

const ev = async (x) => {
  const r = await s('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true, timeout: 60000 });
  if (r.exceptionDetails) return { __err: r.exceptionDetails.text };
  return r.result?.value;
};

const snap = await ev(`(()=>{
  const vis = e => { const r = e.getBoundingClientRect(); const st = getComputedStyle(e);
    return r.width > 1 && r.height > 1 && st.visibility !== 'hidden' && st.display !== 'none' && st.opacity !== '0'; };
  const sel = 'a,button,input,select,textarea,[role=button],[role=link],[role=tab],[role=menuitem],[role=switch],[role=checkbox]';
  const ctrls = [...document.querySelectorAll(sel)].filter(vis).map(e => ({
    tag: e.tagName.toLowerCase(),
    role: e.getAttribute('role') || '',
    text: (e.innerText || e.getAttribute('aria-label') || e.getAttribute('placeholder') || e.getAttribute('value') || '').trim().slice(0, 60),
    href: e.getAttribute('href') || '',
    type: e.getAttribute('type') || '',
    disabled: !!e.disabled,
  }));
  return { url: location.href, title: document.title, ready: document.readyState,
           htmlLen: document.documentElement.innerHTML.length,
           bodyKids: document.body ? document.body.children.length : 0,
           scripts: document.querySelectorAll('script').length,
           chars: document.body ? document.body.innerText.length : 0,
           head: (document.body ? document.body.innerText : '').slice(0, 800), ctrls, n: ctrls.length };
})()`);

const docRes = events.filter(e => e.url === url || e.url.startsWith(url.split('?')[0]));
const result = { requested: url, ts: new Date().toISOString(), docStatus: docRes.map(d => d.status), ...snap };
const txt = JSON.stringify(result, null, 1);
if (out) { fs.writeFileSync(out, txt); console.log('wrote ' + out + ' ' + txt.length + 'B'); }
else console.log(txt);

await send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
ws.close();
