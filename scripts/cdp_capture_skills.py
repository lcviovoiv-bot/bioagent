"""用本地 CDP 抓取上游技能详情页的结构化正文（只读）。

前置：专用 Chrome + --remote-debugging-port=9333，且已登录。
本脚本只做三件事：Page.navigate → 等 .prose 出现 → 取最长 .prose 的 outerHTML。
不发任何写请求，不导出 cookie。

用法：
  python scripts/cdp_capture_skills.py --catalog          # 刷新 name → skill_id 映射
  python scripts/cdp_capture_skills.py --limit 2          # 试抓 2 页做对照
  python scripts/cdp_capture_skills.py --all              # 抓全部待补页面
"""
import argparse
import csv
import json
import os
import re
import sys
import time
import urllib.request

import websocket

PORT = 9333
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = "D:/Bioserver/_deepdive/capture-20261112"
TARGETS = os.path.join(REPO, "docs", "biomni-rebuild", "skill-content-20261112", "capture-targets.csv")
CATALOG = os.path.join(OUT_DIR, "skills-catalog.json")
MANIFEST = os.path.join(OUT_DIR, "capture-manifest.csv")

WAIT_JS = r"""
new Promise((resolve) => {
  const SID = %s, T = %d, t0 = Date.now();
  let matchedAt = 0;
  const pickMax = () => {
    const list = [...document.querySelectorAll('.prose')];
    if (!list.length) return null;
    return list.sort((a, b) => b.innerText.length - a.innerText.length)[0];
  };
  const done = (el, ok, empty) => resolve(JSON.stringify({
    ok: ok, empty: empty, href: location.href,
    title: document.title || '',
    html: el ? el.outerHTML : '',
    proseLen: el ? el.innerText.length : 0,
    heads: el ? el.querySelectorAll('h1,h2,h3,h4').length : 0,
    pre: el ? el.querySelectorAll('pre').length : 0,
    li: el ? el.querySelectorAll('li').length : 0,
    ms: Date.now() - t0,
  }));
  const tick = () => {
    const hasBody = !!document.body;
    const href = location.href || '';
    if (hasBody && href.indexOf(SID) !== -1 && !matchedAt) matchedAt = Date.now();
    const el = hasBody ? pickMax() : null;
    const big = el && el.innerText.length > 400;
    const emptyTxt = hasBody && document.body.innerText.indexOf('No markdown preview is available') !== -1;
    const since = matchedAt ? Date.now() - matchedAt : 0;
    if (big) return done(el, true, emptyTxt);
    if (matchedAt && emptyTxt && since > 8000) return done(el, false, true);
    if (Date.now() - t0 > T) return done(el, false, emptyTxt);
    setTimeout(tick, 350);
  };
  tick();
})
"""


class CDP:
    def __init__(self, port=PORT):
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=5) as r:
            pages = [t for t in json.load(r) if t.get("type") == "page"]
        if not pages:
            raise SystemExit("没有 page target，浏览器是否已启动？")
        page = next((p for p in pages if "biomni.phylo.bio" in (p.get("url") or "")), pages[0])
        self.ws = websocket.create_connection(page["webSocketDebuggerUrl"], timeout=60,
                                              max_size=64 * 1024 * 1024)
        self.n = 0

    def call(self, method, params=None):
        self.n += 1
        self.ws.send(json.dumps({"id": self.n, "method": method, "params": params or {}}))
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get("id") == self.n:
                if "error" in msg:
                    raise RuntimeError(f"{method}: {msg['error']}")
                return msg.get("result", {})

    def eval(self, expr):
        res = self.call("Runtime.evaluate", {
            "expression": expr, "returnByValue": True,
            "awaitPromise": True, "userGesture": True,
        })
        if "exceptionDetails" in res:
            raise RuntimeError(json.dumps(res["exceptionDetails"])[:300])
        return res["result"].get("value")

    def close(self):
        self.ws.close()


def fetch_catalog(cdp):
    js = """(async()=>{
      const r = await fetch('https://api.phylo.bio/v2/know-how/all-skills?include_user=true',
        {credentials:'include', headers:{accept:'application/json'}});
      const j = await r.json();
      return JSON.stringify(j.skills.map(s => ({name: s.name, id: s.id, category: s.category,
        owner: s.owner_type, updated: s.updated_at})));
    })()"""
    items = json.loads(cdp.eval(js))
    os.makedirs(OUT_DIR, exist_ok=True)
    json.dump(items, open(CATALOG, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"catalog: {len(items)} 条 -> {CATALOG}")
    return items


def load_targets():
    rows = list(csv.DictReader(open(TARGETS, encoding="utf-8")))
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--catalog", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--timeout", type=int, default=25000, help="单页等待毫秒")
    args = ap.parse_args()

    cdp = CDP()
    try:
        if args.catalog or not os.path.exists(CATALOG):
            catalog = fetch_catalog(cdp)
        else:
            catalog = json.load(open(CATALOG, encoding="utf-8"))

        by_name = {c["name"]: c["id"] for c in catalog}
        targets = load_targets()
        missing = [t["skill"] for t in targets if t["skill"] not in by_name]
        if missing:
            print(f"警告：{len(missing)} 个技能在上游清单中找不到 -> {missing[:5]}", file=sys.stderr)

        if args.limit:
            targets = targets[: args.limit]
        elif not args.all:
            print("需要 --limit N 或 --all")
            return

        os.makedirs(OUT_DIR, exist_ok=True)
        write_header = not os.path.exists(MANIFEST)
        mf = open(MANIFEST, "a", encoding="utf-8", newline="")
        mw = csv.writer(mf)
        if write_header:
            mw.writerow(["skill", "skill_id", "status", "prose_len", "heads", "pre", "li",
                         "ms", "final_href", "file"])

        ok = empty = fail = 0
        for i, t in enumerate(targets, 1):
            name = t["skill"]
            sid = by_name.get(name)
            if not sid:
                mw.writerow([name, "", "not-in-catalog", 0, 0, 0, 0, 0, "", ""])
                fail += 1
                continue
            url = f"https://biomni.phylo.bio/skills/{sid}"
            cdp.call("Page.navigate", {"url": url})
            try:
                data = json.loads(cdp.eval(WAIT_JS % (json.dumps(sid), args.timeout)))
            except Exception as e:  # noqa: BLE001
                print(f"[{i}/{len(targets)}] {name} ERROR {e}", file=sys.stderr)
                mw.writerow([name, sid, "error", 0, 0, 0, 0, 0, "", ""])
                fail += 1
                continue

            status = "ok" if data["ok"] else ("empty" if data["empty"] else "no-content")
            path = ""
            if data["html"]:
                path = os.path.join(OUT_DIR, f"{name}.html")
                open(path, "w", encoding="utf-8").write(data["html"])
            mw.writerow([name, sid, status, data["proseLen"], data["heads"], data["pre"],
                         data["li"], data["ms"], data["href"], os.path.basename(path)])
            mf.flush()
            if status == "ok":
                ok += 1
            elif status == "empty":
                empty += 1
            else:
                fail += 1
            print(f"[{i}/{len(targets)}] {status:<10} {data['proseLen']:>6}字 "
                  f"h={data['heads']:<3} pre={data['pre']:<3} {name}")
            time.sleep(0.6)

        mf.close()
        print(f"\n汇总：ok={ok} empty={empty} 其他={fail}")
    finally:
        cdp.close()


if __name__ == "__main__":
    main()
