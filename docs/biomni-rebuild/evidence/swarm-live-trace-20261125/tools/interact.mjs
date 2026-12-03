// Click a member node in the replay Agents panel and observe what loads.
import fs from 'node:fs';
const PORT = 9333;
const url = 'https://biomni.phylo.bio/replay/share_e0967dcbdf52481e8ce09892bf190be8';
const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
const ws = new WebSocket(t.webSocketDebuggerUrl);
let id = 0; const pending = new Map(); const reqs = [];
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
await new Promise(r => ws.addEventListener('open', r, { once: true }));
ws.addEventListener('message', ev => {
  let m; try { m = JSON.parse(ev.data); } catch { return; }
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); return; }
  if (m.method === 'Network.responseReceived') {
    const r = m.params.response;
    if (/api\.phylo\.bio/.test(r.url)) reqs.push(`${r.status} ${r.mimeType} ${r.url.replace('https://api.phylo.bio', '')}`);
  }
});
await send('Network.enable'); await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url });
await new Promise(r => setTimeout(r, 14000));

const ev = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value;

const before = await ev(`document.body.innerText.length`);
const clickLog = [];
// try clicking the first member card by its task name
for (const target of ['Neurological system', 'Neuromuscular system']) {
  const r = await ev(`(() => {
    const els = [...document.querySelectorAll('div,button,a,li')].filter(e => e.textContent.trim() === ${JSON.stringify(target)});
    if (!els.length) return 'not-found';
    const el = els[els.length - 1];
    let n = el; for (let i = 0; i < 6 && n; i++) { if (n.getAttribute('role') === 'button' || n.tagName === 'BUTTON' || n.tagName === 'A' || getComputedStyle(n).cursor === 'pointer') break; n = n.parentElement; }
    (n || el).click();
    return 'clicked:' + ((n || el).tagName);
  })()`);
  clickLog.push(`${target} -> ${r}`);
  await new Promise(r2 => setTimeout(r2, 6000));
  const snap = await ev(`JSON.stringify({len:document.body.innerText.length, tail:document.body.innerText.slice(-1500)})`);
  clickLog.push(`after ${target}: ${snap}`);
}

// also probe the 聊天室 tab
const tab = await ev(`(() => {
  const els=[...document.querySelectorAll('button,div,span')].filter(e=>e.textContent.trim()==='聊天室');
  if(!els.length) return 'no-chat-tab';
  els[els.length-1].click(); return 'chat-tab-clicked';
})()`);
await new Promise(r => setTimeout(r, 5000));
const chat = await ev(`JSON.stringify({len:document.body.innerText.length, tail:document.body.innerText.slice(-1200)})`);
const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync('E:/tmp/biomni-swarm-20261125/pages/member-click.png', Buffer.from(shot.data, 'base64'));
console.log('before text len:', before);
console.log(clickLog.join('\n'));
console.log('chat tab:', tab, '\n', chat);
console.log('--- api requests after load:\n' + [...new Set(reqs)].join('\n'));
ws.close(); await fetch(`http://127.0.0.1:${PORT}/json/close/${t.id}`);
