import { writeFileSync } from "node:fs";
const ENDPOINT = "http://127.0.0.1:9222";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pickTarget() {
  const list = await (await fetch(ENDPOINT + "/json/list")).json();
  const pages = list.filter((t) => t.type === "page");
  const p = pages.find((t) => (t.url || "").includes("biomni.phylo.bio") && !(t.url || "").includes("signin"));
  if (!p) throw new Error("no logged-in biomni tab; urls=" + pages.map(t=>t.url).join(" | "));
  return p;
}

class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener("open", () => res());
      this.ws.addEventListener("error", (e) => rej(e));
    });
    this.ws.addEventListener("message", (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() { try { this.ws.close(); } catch {} }
}

const target = await pickTarget();
console.log("TARGET", target.url, target.title);
const cdp = new CDP(target.webSocketDebuggerUrl);
await cdp.ready;
await cdp.send("Page.enable");
await cdp.send("Runtime.enable");
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1680, height: 1050, deviceScaleFactor: 1, mobile: false });

async function evalJSON(expression) {
  const res = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails));
  const v = res.result?.value;
  if (typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
  return v;
}

const probe = await evalJSON(`(() => {
  const re = /bill|pay|plan|upgrade|credit|top.?up|usage|pricing|subscri|套餐|升级|支付|账单|积分|余额|用量|订阅|购买|充值|Plan|Billing|Credits|Usage|Pricing|Stripe|invoice|发票/i;
  const els = Array.from(document.querySelectorAll('a,button,[role="button"],[role="tab"],[role="menuitem"],nav *,aside *,header *,[data-state]'));
  const hits = [];
  const seen = new Set();
  for (const el of els) {
    const text = (el.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 120);
    const aria = (el.getAttribute("aria-label") || "") + " " + (el.getAttribute("title") || "");
    const href = el.getAttribute("href") || "";
    const blob = text + " " + aria + " " + href;
    if (!re.test(blob)) continue;
    const key = text + "|" + href + "|" + el.tagName;
    if (seen.has(key)) continue;
    seen.add(key);
    const r = el.getBoundingClientRect();
    hits.push({
      tag: el.tagName.toLowerCase(),
      text,
      aria: aria.trim().slice(0, 80),
      href,
      role: el.getAttribute("role") || "",
      cx: Math.round(r.x + r.width/2),
      cy: Math.round(r.y + r.height/2),
      w: Math.round(r.width),
      h: Math.round(r.height),
      visible: r.width > 0 && r.height > 0,
    });
  }
  // also list settings nav/tabs
  const tabs = Array.from(document.querySelectorAll('[role="tab"], nav a, aside a, [data-radix-collection-item]')).map(el => ({
    text: (el.innerText||"").replace(/\\s+/g," ").trim().slice(0,80),
    href: el.getAttribute("href")||"",
    role: el.getAttribute("role")||"",
  })).filter(x => x.text).slice(0, 40);
  // body keywords
  const body = (document.body.innerText||"").replace(/\\s+/g," ");
  const keywordHits = [];
  for (const kw of ["Plan","Billing","Credits","Usage","Upgrade","Pricing","套餐","升级","积分","账单","用量","订阅","支付","充值","Stripe","invoice"]) {
    if (body.includes(kw)) keywordHits.push(kw);
  }
  return JSON.stringify({
    url: location.href,
    title: document.title,
    nodeCount: document.querySelectorAll("*").length,
    hits,
    tabs,
    keywordHits,
    bodySample: body.slice(0, 2500),
  });
})()`);

writeFileSync("D:/Bioserver/_ui_capture/pages/_probe_billing.json", JSON.stringify(probe, null, 2), "utf8");
console.log(JSON.stringify(probe, null, 2));
cdp.close();
