// 判定"冻结"的真实性质：主线程死锁？还是执行上下文被替换导致求值挂死？
// 用法: node atlas_verdict.mjs <url> [out.json]
const PORT = Number(process.env.CDP_PORT || 9444);
const fs = await import('node:fs');
const url = process.argv[2];
const out = process.argv[3] || null;
const T = Number(process.env.CALL_TIMEOUT || 8000);
const WAIT = Number(process.env.WAIT_MS || 13000);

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
  catch (e) { steps[name] = { ok: false, ms: Date.now() - t0, err: String(e).slice(0, 150) }; return null; }
};

const LOCALE = process.env.LOCALE || '';
if (LOCALE) {
  await send('Storage.setCookies', { cookies: [{
    name: 'bioagent.locale', value: LOCALE, domain: 'bioagent.cloud', path: '/',
    expires: Math.floor(Date.now() / 1000) + 3600, secure: true, sameSite: 'Lax' }] }).catch(() => {});
}

const INJECT = `(()=>{window.__ticks=0;setInterval(()=>{window.__ticks++},250);
  window.__start=Date.now();})();`;

const tgt = await step('createTarget', () => send('Target.createTarget', { url: 'about:blank' }));
const att = await step('attach', () => send('Target.attachToTarget', { targetId: tgt.targetId, flatten: true }));
const s = (m, p) => send(m, p, att.sessionId);
await step('Page.enable', () => s('Page.enable'));
await step('Runtime.enable', () => s('Runtime.enable'));
await step('inject', () => s('Page.addScriptToEvaluateOnNewDocument', { source: INJECT }));
await step('navigate', () => s('Page.navigate', { url }));
await sleep(WAIT);

const ctxs = evs.filter(e => e.m === 'Runtime.executionContextCreated').map(e => ({
  id: e.p.context.id, aux: e.p.context.auxData, origin: (e.p.context.origin || '').slice(0, 40),
}));
const lastCtx = ctxs.slice(-1)[0];

const A = await step('eval:default', () => s('Runtime.evaluate', {
  expression: '({v:1,t:typeof window.__ticks==="number"?window.__ticks:-1,href:location.href})', returnByValue: true,
}));
const B = lastCtx ? await step('eval:ctx' + lastCtx.id, () => s('Runtime.evaluate', {
  expression: '({v:1,t:typeof window.__ticks==="number"?window.__ticks:-1,href:location.href})',
  returnByValue: true, contextId: lastCtx.id,
})) : null;

const shotPath = out ? out.replace(/\.json$/, '.png') : null;
const shot = await step('captureScreenshot', async () => {
  const r = await s('Page.captureScreenshot', { format: 'png' });
  if (shotPath) fs.writeFileSync(shotPath, Buffer.from(r.data, 'base64'));
  return r.data.length;
});

const nac = await step('navigate-again-read', async () => {
  // 二次导航后 context 应重建：若 evaluate 恢复，说明先前是 context 失效
  await s('Page.navigate', { url });
  await sleep(6000);
  return s('Runtime.evaluate', { expression: '({after:"renav",href:location.href,ticks:window.__ticks??-1})', returnByValue: true });
});

const result = {
  url, locale: LOCALE || '(unchanged)', ts: new Date().toISOString(),
  steps,
  contexts: ctxs,
  eval_default: A?.result?.value ?? null,
  eval_last_ctx: B?.result?.value ?? null,
  screenshot_bytes: shot ?? null,
  screenshot_path: shotPath,
  after_renav: nac?.result?.value ?? null,
  event_counts: evs.reduce((a, e) => (a[e.m] = (a[e.m] || 0) + 1, a), {}),
  nav_events: evs.filter(e => e.m.startsWith('Page.frame') || e.m === 'Page.navigatedWithinDocument')
    .map(e => ({ m: e.m, url: (e.p.frame?.url || e.p.url || '').slice(0, 90), reason: e.p.reason })),
};
const txt = JSON.stringify(result, null, 1);
if (out) { fs.writeFileSync(out, txt); console.log('wrote ' + out); } else console.log(txt);
await send('Target.closeTarget', { targetId: tgt.targetId }).catch(() => {});
ws.close();
