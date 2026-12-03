// 语言对照实验：同一 URL，分别以 zh / en 打开，判断冻结是否由中文框架本地化引起
// 用法: node locale_test.mjs <url> <zh|en> [out.json]
const PORT = Number(process.env.CDP_PORT || 9444);
const fs = await import('node:fs');
const url = process.argv[2];
const lang = process.argv[3] || 'zh';
const out = process.argv[4] || null;
const T = Number(process.env.CALL_TIMEOUT || 9000);
const WAIT = Number(process.env.WAIT_MS || 11000);

const ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
const ws = new WebSocket(ver.webSocketDebuggerUrl);
let id = 0; const pending = new Map(); const evs = [];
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
    m.error ? p.rej(new Error(`${p.method} ERR ${JSON.stringify(m.error).slice(0, 200)}`)) : p.res(m.result);
  } else if (m.method) evs.push({ m: m.method, p: m.params });
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const steps = {};
const step = async (name, fn) => {
  const t0 = Date.now();
  try { const v = await fn(); steps[name] = { ok: true, ms: Date.now() - t0 }; return v; }
  catch (e) { steps[name] = { ok: false, ms: Date.now() - t0, err: String(e).slice(0, 160) }; return null; }
};

// 1) 写语言 cookie（browser 级，作用于默认 context）
const setCookie = await step('Storage.setCookies', () => send('Storage.setCookies', {
  cookies: [{
    name: 'bioagent.locale', value: lang, domain: 'bioagent.cloud', path: '/',
    expires: Math.floor(Date.now() / 1000) + 3600, secure: true, sameSite: 'Lax',
  }],
}));

// 2) 关掉旧的 apps 页，新开
const all = await step('Target.getTargets', () => send('Target.getTargets'));
for (const t of (all?.targetInfos || []).filter(x => x.type === 'page' && x.url.includes('workbench/apps'))) {
  await step('close:' + t.targetId.slice(0, 8), () => send('Target.closeTarget', { targetId: t.targetId }));
}
await sleep(800);

const tgt = await step('Target.createTarget', () => send('Target.createTarget', { url: 'about:blank' }));
const att = await step('Target.attachToTarget', () => send('Target.attachToTarget', { targetId: tgt.targetId, flatten: true }));
const sid = att.sessionId;
const s = (m, p) => send(m, p, sid);
await step('Page.enable', () => s('Page.enable'));
await step('Network.enable', () => s('Network.enable'));
await step('Runtime.enable', () => s('Runtime.enable'));
await step('Page.navigate', () => s('Page.navigate', { url }));
await sleep(WAIT);

const ev = async (x) => {
  const r = await s('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true, timeout: T });
  if (r.exceptionDetails) return { __err: (r.exceptionDetails.exception?.description || '').slice(0, 240) };
  return r.result?.value;
};

const state = await step('eval:state', () => ev(`(()=>{
  const zhCount = (document.body.innerText.match(/[\\u4e00-\\u9fa5]/g)||[]).length;
  return { url: location.href, title: document.title, ready: document.readyState,
    chars: document.body.innerText.length, zhChars: zhCount,
    head: document.body.innerText.slice(0, 320),
    iframes: [...document.querySelectorAll('iframe')].map(f=>({src:(f.src||'').slice(0,80),w:Math.round(f.getBoundingClientRect().width)})),
    ctrls: document.querySelectorAll('a,button,input,select').length };
})()`));

// 3) 复位 zh
if (lang === 'en') {
  await step('restore-zh', () => send('Storage.setCookies', {
    cookies: [{ name: 'bioagent.locale', value: 'zh', domain: 'bioagent.cloud', path: '/',
      expires: Math.floor(Date.now() / 1000) + 31536000, secure: true, sameSite: 'Lax' }],
  }));
}

const result = { url, lang, ts: new Date().toISOString(), setCookieOk: !!setCookie, steps,
  frozen: !state, state: state ? state : null,
  event_counts: evs.reduce((a, e) => (a[e.m] = (a[e.m] || 0) + 1, a), {}) };
const txt = JSON.stringify(result, null, 1);
if (out) { fs.writeFileSync(out, txt); console.log('wrote ' + out + ' ' + txt.length + 'B'); } else console.log(txt);
ws.close();
