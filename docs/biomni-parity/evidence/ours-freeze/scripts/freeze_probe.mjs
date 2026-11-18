// 冻结定位：在主线程死循环时用 Debugger.pause 抓调用栈
// 用法: node freeze_probe.mjs <url> [out.json]
const PORT = Number(process.env.CDP_PORT || 9444);
const fs = await import('node:fs');
const url = process.argv[2];
const out = process.argv[3] || null;
const T = Number(process.env.CALL_TIMEOUT || 10000);
const WAIT = Number(process.env.WAIT_MS || 9000);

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
  } else if (m.method) {
    evs.push({ m: m.method, p: m.params, sid: m.sessionId });
  }
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const steps = {};
const step = async (name, fn) => {
  const t0 = Date.now();
  try { const v = await fn(); steps[name] = { ok: true, ms: Date.now() - t0 }; return v; }
  catch (e) { steps[name] = { ok: false, ms: Date.now() - t0, err: String(e).slice(0, 160) }; return null; }
};

// 1) 清理旧的冻结页
const all = await step('Target.getTargets', () => send('Target.getTargets'));
const stale = (all?.targetInfos || []).filter(t => t.type === 'page' && t.url.includes('workbench/apps'));
const closed = [];
for (const t of stale) {
  const r = await step('close:' + t.targetId.slice(0, 8), () => send('Target.closeTarget', { targetId: t.targetId }));
  closed.push({ url: t.url.slice(0, 60), ok: !!r });
}
await sleep(1200);

// 2) 新开页面（默认 context → 带登录 cookie）
const tgt = await step('Target.createTarget', () => send('Target.createTarget', { url: 'about:blank' }));
const att = await step('Target.attachToTarget', () => send('Target.attachToTarget', { targetId: tgt.targetId, flatten: true }));
const sid = att.sessionId;
const s = (m, p) => send(m, p, sid);

await step('Page.enable', () => s('Page.enable'));
await step('Debugger.enable', () => s('Debugger.enable'));
await step('Runtime.enable', () => s('Runtime.enable'));
await step('Page.navigate', () => s('Page.navigate', { url }));
await sleep(WAIT);

// 3) 死循环中打断，抓栈
const paused = await step('Debugger.pause', () => s('Debugger.pause'));
await sleep(2500);

const pauseEv = evs.filter(e => e.m === 'Debugger.paused').slice(-1)[0];
let frames = [];
let scriptInfo = null;
if (pauseEv) {
  const cf = pauseEv.p.callFrames || [];
  const sid0 = cf[0]?.location?.scriptId;
  frames = cf.slice(0, 25).map(f => ({
    fn: f.functionName || '(anonymous)',
    url: (f.url || '').replace('https://bioagent.cloud', '').slice(0, 110),
    line: f.location.lineNumber + 1,
    col: f.location.columnNumber,
    scriptId: f.location.scriptId,
  }));
  if (sid0) {
    const src = await step('Debugger.getScriptSource', () => s('Debugger.getScriptSource', { scriptId: sid0 }));
    if (src?.scriptSource) {
      const lines = src.scriptSource.split('\n');
      const ln = (cf[0].location.lineNumber) || 0;
      const col = cf[0].location.columnNumber || 0;
      if (process.env.DUMP_SRC === '1') {
        const p = process.env.DUMP_PATH || '/e/biomni-dive-20261118/evidence/frozen-script.js';
        fs.writeFileSync(p, src.scriptSource);
        console.log('dumped ' + p + ' ' + src.scriptSource.length + ' chars');
      }
      scriptInfo = {
        scriptId: sid0,
        totalLines: lines.length,
        totalChars: src.scriptSource.length,
        line: lines[ln] ? lines[ln].slice(Math.max(0, col - 500), col + 500) : null,
        head: src.scriptSource.slice(0, 400),
        around: lines.slice(Math.max(0, ln - 2), ln + 3).map(x => x.slice(0, 300)),
      };
    }
  }
} else {
  // 没拿到 paused：可能是 JS 已在长任务外（如卡在解析巨量 JSON / 布局），退回取 target 状态
  frames = [];
}

// 4) 恢复并读状态（若已 resume 仍冻结，说明不是单点死循环）
await step('Debugger.resume', () => s('Debugger.resume')).catch(() => {});
await sleep(600);
const state = await step('eval:state', () => s('Runtime.evaluate', {
  expression: `(()=>({url:location.href,title:document.title,chars:document.body?document.body.innerText.length:-1,
    head:(document.body?document.body.innerText:'').slice(0,300),
    iframes:[...document.querySelectorAll('iframe')].map(f=>({src:(f.src||'').slice(0,90),w:Math.round(f.getBoundingClientRect().width)}))}))()`,
  returnByValue: true, awaitPromise: false,
}));

const result = {
  requested: url, ts: new Date().toISOString(),
  closed_stale: closed,
  steps,
  paused: !!pauseEv,
  pause_reason: pauseEv?.p?.reason,
  frames,
  script: scriptInfo,
  state: state?.result?.value ?? null,
  event_counts: evs.reduce((a, e) => (a[e.m] = (a[e.m] || 0) + 1, a), {}),
  exceptions: evs.filter(e => e.m === 'Runtime.exceptionThrown').slice(-8).map(e => ({
    text: (e.p.exceptionDetails?.exception?.description || e.p.exceptionDetails?.text || '').slice(0, 260),
  })),
  console_tail: evs.filter(e => e.m === 'Runtime.consoleAPICalled').slice(-14).map(e => ({
    t: e.p.type, v: (e.p.args || []).map(a => String(a.value ?? a.description ?? '').slice(0, 100)).join(' '),
  })),
};
const txt = JSON.stringify(result, null, 1);
if (out) { fs.writeFileSync(out, txt); console.log('wrote ' + out + ' ' + txt.length + 'B'); } else console.log(txt);
ws.close();
