/**
 * 旧版 vs 新版：本地化注入的收敛性对照。
 *
 * 用最小 DOM stub 复刻真实 MutationObserver 语义——**写入与当前值相同的字符串，
 * 同样会入队一条 characterData record**（DOM 规范如此，这正是缺陷成因）。回调按微任务
 * 调度，与浏览器一致。
 *
 * 旧版（HEAD 的 localize-frame.ts + 含自映射的 atlas-zh.ts）在 zh 态会无限自触发，
 * 本脚本用调用计数上限把它判成 "diverged"；新版应收敛到个位数。
 *
 * 运行：node scripts/r4_freeze_proof.mjs
 */
import fs from "node:fs";

const LIMIT = 50000;
const OUT = "E:/biomni-dive-20261118/evidence/r4a-freeze-proof-convergence.json";

// ---------------------------------------------------------------- DOM stub
let observerCb = null;
let pending = 0;
let microScheduled = false;
let target = null;

function notifyMutation() {
  if (!observerCb || !target) return;
  pending += 1;
  if (!microScheduled) {
    microScheduled = true;
    queueMicrotask(flushMicro);
  }
}

function flushMicro() {
  microScheduled = false;
  const n = pending;
  pending = 0;
  if (n > 0 && observerCb) observerCb(n);
}

class TextNode {
  constructor(value) {
    this._v = value;
    this.writes = 0;
  }
  get nodeValue() {
    return this._v;
  }
  set nodeValue(v) {
    this.writes += 1;
    this._v = v;
    notifyMutation(); // 同值也通知：这就是缺陷能形成闭环的原因
  }
  get textContent() {
    return this._v;
  }
}

class Element {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.attrs = new Map();
    this.textWrites = 0;
  }
  append(...kids) {
    for (const k of kids) {
      k.parent = this;
      this.children.push(k);
    }
  }
  appendChild(k) {
    this.append(k);
    return k;
  }
  get id() {
    return this.attrs.get("id") ?? "";
  }
  set id(v) {
    this.attrs.set("id", v);
  }
  getAttribute(n) {
    return this.attrs.get(n) ?? null;
  }
  setAttribute(n, v) {
    this.attrs.set(n, v);
  }
  get textContent() {
    if (this.children.length === 1 && this.children[0] instanceof TextNode) return this.children[0].nodeValue;
    return this.children.map((c) => c.textContent ?? "").join("");
  }
  set textContent(v) {
    this.textWrites += 1;
    this.children = [new TextNode(v)];
    notifyMutation();
  }
  querySelectorAll(sel) {
    const out = [];
    const visit = (node) => {
      if (node instanceof TextNode) return;
      if (sel === "*" || node.tagName === sel) out.push(node);
      node.children.forEach(visit);
    };
    visit(this);
    return out;
  }
}

class StubDocument {
  constructor() {
    this.documentElement = new Element("html");
    this.head = new Element("head");
    this.body = new Element("body");
    this.documentElement.append(this.head, this.body);
    this.treeWalks = 0;
  }
  createElement(tag) {
    return new Element(tag);
  }
  getElementById(id) {
    return this.querySelectorAll("*").find((e) => e.getAttribute("id") === id) ?? null;
  }
  querySelectorAll(sel) {
    return this.documentElement.querySelectorAll(sel);
  }
  createTreeWalker(root) {
    this.treeWalks += 1;
    const texts = [];
    const visit = (n) => {
      if (n instanceof TextNode) texts.push(n);
      else n.children.forEach(visit);
    };
    visit(root);
    let i = -1;
    return {
      currentNode: null,
      nextNode() {
        i += 1;
        if (i >= texts.length) return false;
        this.currentNode = texts[i];
        return true;
      },
    };
  }
}

// ---------------------------------------------------------------- 词表
const OLD_ZH = {
  "Column Weights": "列权重",
  "Target profile": "靶点档案",
  "Target Atlas": "Target Atlas", // 自映射：唯一的祸根
  "Alzheimer's Disease Therapeutic Target Prioritization": "阿尔茨海默病治疗靶点优先级排序",
};
const NEW_ZH = { ...OLD_ZH };
delete NEW_ZH["Target Atlas"];

const DOC_HTML = [
  "Target Atlas", // 品牌名，页面上出现 3 次（tab / 面包屑 / 标题）
  "Column Weights",
  "Target Atlas",
  "Target profile",
  "Target Atlas",
];

// ---------------------------------------------------------------- 旧版实现（逐行对应 HEAD）
function makeTranslator(map, opts) {
  const TEXT_MAP = new Map(Object.entries(map).filter(([en]) => en.length > 1));
  let calls = 0;

  function translateDoc(doc) {
    calls += 1;
    // 发散时不能真递归到爆炸：记标志后停止本次调用，让脚本能收尾并报告数字
    if (calls > LIMIT) {
      opts.divergedFlag.value = true;
      return;
    }
    const walker = doc.createTreeWalker(doc.body);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      const raw = node.nodeValue ?? "";
      const key = raw.trim();
      if (!key) continue;
      const zh = TEXT_MAP.get(key);
      if (!zh) continue;
      if (opts.idempotent) {
        if (zh === key) continue;
        const next = raw.replace(key, zh);
        if (next !== raw) node.nodeValue = next;
      } else {
        node.nodeValue = raw.replace(key, zh); // 旧版：无条件写
      }
    }
    if (!opts.idempotent) {
      for (const option of doc.querySelectorAll("option")) {
        const key = (option.textContent ?? "").trim();
        const zh = TEXT_MAP.get(key);
        if (zh) option.textContent = zh;
      }
    }
  }

  return {
    translateDoc,
    get calls() {
      return calls;
    },
  };
}

// ---------------------------------------------------------------- 场景
function buildDoc() {
  const doc = new StubDocument();
  for (const line of DOC_HTML) {
    const h = new Element("h1");
    h.append(new TextNode(line));
    doc.body.append(h);
  }
  return doc;
}

async function run(label, map, opts) {
  opts.divergedFlag = { value: false };
  opts.scheduled = false;
  const doc = buildDoc();
  const tr = makeTranslator(map, opts);
  pending = 0;
  microScheduled = false;
  observerCb = null;
  target = doc.body;

  // 与真实实现一致的观察器：新版合并到宏任务，旧版直接再跑
  let timerRuns = 0;
  const obs = {
    observe() {
      observerCb = (n) => {
        if (opts.schedule) {
          if (opts.scheduled) return;
          opts.scheduled = true;
          timerRuns += 1;
          setTimeout(() => {
            opts.scheduled = false;
            tr.translateDoc(doc);
          }, 0);
        } else {
          tr.translateDoc(doc);
        }
      };
    },
  };

  let diverged = false;
  let error = null;
  try {
    tr.translateDoc(doc); // 首屏
    obs.observe();
    // 真实时序：首屏之后应用还在异步渲染（表格/分页/筛选），这批节点会触发观察器。
    // 缺陷就在这一次外部 mutation 之后形成自触发闭环。
    const late = new Element("td");
    late.append(new TextNode("Target Atlas"));
    doc.body.append(late);
    notifyMutation();
  } catch (e) {
    diverged = e.code === "DIVERGED";
    error = e.message;
  }

  // 让微任务/宏任务各跑 400ms
  await new Promise((r) => setTimeout(r, 400));
  diverged = diverged || opts.divergedFlag.value === true;

  const texts = doc.querySelectorAll("h1").map((h) => h.textContent);
  return {
    label,
    diverged,
    error,
    translateCalls: tr.calls,
    scheduledRuns: timerRuns,
    treeWalks: doc.treeWalks,
    rendered: texts,
  };
}

const oldRes = await run("old（含自映射，无条件写）", OLD_ZH, { idempotent: false, schedule: false });
const newRes = await run("new（无自映射 + 幂等 + 合并调度）", NEW_ZH, { idempotent: true, schedule: true });

const out = {
  generated_at: new Date().toISOString(),
  method:
    "最小 DOM stub；nodeValue/textContent 的 setter 对同值写入也发 mutation 通知（与 DOM 规范一致）；观察器回调按微任务调度。旧版不设调度合并，直接递归。",
  limit: LIMIT,
  cases: [oldRes, newRes],
};
fs.writeFileSync(OUT, JSON.stringify(out, null, 2));

console.log("old:", {
  diverged: oldRes.diverged,
  calls: oldRes.translateCalls,
  walks: oldRes.treeWalks,
  rendered: oldRes.rendered,
});
console.log("new:", {
  diverged: newRes.diverged,
  calls: newRes.translateCalls,
  walks: newRes.treeWalks,
  rendered: newRes.rendered,
});
