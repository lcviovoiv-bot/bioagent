// 冻结期间仍可读的证据：把 iframe 的 DOM 变更计数写进 document.title，
// 再用 Target.getTargetInfo（browser 进程，不需要渲染主线程）读取。
// 用法: node mutation_probe.mjs <url> [out.json]
const PORT = Number(process.env.CDP_PORT || 9444);
const fs = await import('node:fs');
const url = process.argv[2];
const out = process.argv[3] || null;
const T = Number(process.env.CALL_TIMEOUT || 8000);
const WAIT = Number(process.env.WAIT_MS || 13000);

const ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
const ws = new WebSocket(ver.webSocketDebuggerUrl);
let id = 0; const pending = new Map();
const send = (method, params = {}, sessionId) => {
  const i = ++id;
  const p = new Promise((res, rej) => {
    const timer = setTimeout(() => { pending.delete(i); rej(new Error(`TIMEOUT ${T}ms: ${method}`)); }, T);
    pending.set(i, { res, rej, timer, method });
  });
  ws.send(JSON.stringify(sessionId ? { id: i, method, params, sessionId } : { id: i, method, params }));
  return p;
};
await new Promise(r => ws.addEventListener('open', r, { once: true }));
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id); clearTimeout(p.timer); pending.delete(m.id);
    m.error ? p.rej(new Error(`${p.method} ERR ${JSON.stringify(m.error).slice(0, 160)}`)) : p.res(m.result);
  }
});
const sleep = ms => new Promise(r => setTimeout(r, ms));

const LOCALE = process.env.LOCALE || '';
if (LOCALE) {
  await send('Storage.setCookies', { cookies: [{
    name: 'bioagent.locale', value: LOCALE, domain: 'bioagent.cloud', path: '/',
    expires: Math.floor(Date.now() / 1000) + 3600, secure: true, sameSite: 'Lax' }] }).catch(() => {});
}

const INJECT = `(() => {
  if (window.__mcHooked) return;
  window.__mcHooked = 1;
  const start = Date.now();
  const count = { child: 0, attr: 0, char: 0, batches: 0, firstAt: null };
  let hooked = false;
  const iv = setInterval(() => {
    if (!hooked) {
      const f = [...document.querySelectorAll('iframe')].find(x => x.src && x.src.includes('bioagent-apps'));
      let doc = null;
      try { doc = f && f.contentDocument; } catch (e) { doc = null; }
      if (doc && doc.body) {
        hooked = true;
        new MutationObserver(list => {
          count.batches++;
          if (count.firstAt === null) count.firstAt = Date.now() - start;
          for (const m of list) {
            if (m.type === 'childList') count.child++;
            else if (m.type === 'attributes') count.attr++;
            else count.char++;
          }
        }).observe(doc.body, { childList: true, subtree: true, attributes: true, characterData: true });
        window.__mcDoc = doc;
      }
    }
    // 标题是 browser 进程侧的字段，主线程冻结后依然可读
    const el = Date.now() - start;
    const els = window.__mcDoc ? window.__mcDoc.querySelectorAll('*').length : -1;
    document.title = 'MC|' + el + '|' + count.child + '|' + count.attr + '|' + count.char + '|' + count.batches + '|' + els;
  }, 250);
  setTimeout(() => clearInterval(iv), 40000);
})();`;

const tgt = await send('Target.createTarget', { url: 'about:blank' });
const att = await send('Target.attachToTarget', { targetId: tgt.targetId, flatten: true });
const s = (m, p) => send(m, p, att.sessionId);
await s('Page.enable', {});
await s('Runtime.enable', {});
const inj = await s('Page.addScriptToEvaluateOnNewDocument', { source: INJECT }).catch(e => ({ err: String(e) }));
await s('Page.navigate', { url });

// 冻结期间用 browser 进程读标题
const samples = [];
for (let i = 0; i < Math.ceil(WAIT / 1000); i++) {
  await sleep(1000);
  const info = await send('Target.getTargetInfo', { targetId: tgt.targetId }).catch(e => null);
  if (info?.targetInfo?.title) samples.push({ t: i + 1, title: info.targetInfo.title });
}

const last = samples.slice(-1)[0]?.title || '';
const parsed = last.startsWith('MC|') ? (() => {
  const [, el, child, attr, char, batches, els] = last.split('|');
  return { elapsed_ms: Number(el), child, attr, char, batches, elements: els };
})() : null;

const result = {
  url, locale: LOCALE || '(unchanged)', ts: new Date().toISOString(),
  injected: !inj.err,
  samples,
  last_parsed: parsed,
  // 关键判据：标题里的 mutation 数在 12s 内是否仍在增长
  still_mutating: samples.length >= 3 &&
    samples[samples.length - 1].title !== samples[samples.length - 3].title,
};
const txt = JSON.stringify(result, null, 1);
if (out) { fs.writeFileSync(out, txt); console.log('wrote ' + out); } else console.log(txt);
await send('Target.closeTarget', { targetId: tgt.targetId }).catch(() => {});
ws.close();
