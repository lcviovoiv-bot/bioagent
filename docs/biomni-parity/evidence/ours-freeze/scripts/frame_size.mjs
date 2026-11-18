// 量测 app iframe 的 DOM 规模（同源可直接读 contentDocument）
// 用法: node frame_size.mjs <url> <zh|en> [out.json]
const PORT = Number(process.env.CDP_PORT || 9444);
const fs = await import('node:fs');
const url = process.argv[2];
const lang = process.argv[3] || 'zh';
const out = process.argv[4] || null;
const T = Number(process.env.CALL_TIMEOUT || 9000);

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
const step = async (fn) => { try { return await fn(); } catch (e) { return { __timeout: String(e).slice(0, 90) }; } };

await step(() => send('Storage.setCookies', { cookies: [{
  name: 'bioagent.locale', value: lang, domain: 'bioagent.cloud', path: '/',
  expires: Math.floor(Date.now() / 1000) + 3600, secure: true, sameSite: 'Lax' }] }));

const tgt = await step(() => send('Target.createTarget', { url: 'about:blank' }));
const att = await step(() => send('Target.attachToTarget', { targetId: tgt.targetId, flatten: true }));
const s = (m, p) => send(m, p, att.sessionId);
await step(() => s('Page.enable', {}));
await step(() => s('Runtime.enable', {}));
await step(() => s('Page.navigate', { url }));
await sleep(Number(process.env.WAIT_MS || 11000));

const probe = await step(() => s('Runtime.evaluate', {
  expression: `(()=>{
    const f=[...document.querySelectorAll('iframe')].find(x=>x.src.includes('bioagent-apps'));
    if(!f) return {noIframe:true};
    let doc=null; try{ doc=f.contentDocument }catch(e){ return {crossOrigin:String(e).slice(0,60)} }
    if(!doc) return {noDoc:true};
    const all=doc.querySelectorAll('*');
    const attrs=all.length*4;
    let textNodes=0, textChars=0;
    if(doc.body){
      const w=doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
      while(w.nextNode()){ textNodes++; textChars+=(w.currentNode.nodeValue||'').length }
    }
    const ZH=/[\\u4e00-\\u9fa5]/;
    let zhNodes=0;
    if(doc.body){ const w=doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
      while(w.nextNode()){ if(ZH.test(w.currentNode.nodeValue||'')) zhNodes++ } }
    const withAttr={};
    for(const a of ['placeholder','title','aria-label','alt']){
      withAttr[a]=doc.querySelectorAll('['+a+']').length;
    }
    return { src:f.src.slice(-40), width:Math.round(f.getBoundingClientRect().width),
      hostElements: document.querySelectorAll('*').length,
      elements: all.length, textNodes, textChars, zhTextNodes: zhNodes,
      attrTargets: withAttr, options: doc.querySelectorAll('option').length,
      tables: doc.querySelectorAll('table').length, rows: doc.querySelectorAll('tr').length };
  })()`,
  returnByValue: true, awaitPromise: false,
}));

const result = { url, lang, ts: new Date().toISOString(), frozen: !!probe.__timeout, probe: probe.result?.value ?? probe };
const txt = JSON.stringify(result, null, 1);
if (out) { fs.writeFileSync(out, txt); console.log('wrote ' + out); } else console.log(txt);
await step(() => send('Target.closeTarget', { targetId: tgt.targetId }));
ws.close();
