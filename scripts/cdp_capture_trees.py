"""抓取技能包内文件树（Files 页签），只读。

流程：进入 /skills/<skill_id> → 等正文渲染 → 真实鼠标点击 Files 页签
→ 展开全部折叠目录 → 读每行（缩进/是否目录/文件名/格式/大小）→ 存 JSON。

上游的页签是受控组件，el.click() 不生效，必须走 CDP Input.dispatchMouseEvent。

用法：
  python scripts/cdp_capture_trees.py --limit 2
  python scripts/cdp_capture_trees.py --all
"""
import argparse
import json
import os
import re
import sys
import time

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
from cdp_capture_skills import CDP  # noqa: E402

CAP = "D:/Bioserver/_deepdive/capture-20261112"
OUT = os.path.join(CAP, "trees")
CATALOG = os.path.join(CAP, "skills-catalog.json")
INDEX = os.path.join(REPO, "src", "lib", "biomni", "skills-index.ts")

EXTRACT = r"""
(() => {
  const lbl = [...document.querySelectorAll('p')].find(e => e.textContent.trim() === 'Package files');
  if (!lbl) return JSON.stringify({ok: false, reason: 'no-panel'});
  const list = lbl.closest('div').parentElement.querySelector('.space-y-1');
  if (!list) return JSON.stringify({ok: true, rows: []});
  const rows = [...list.querySelectorAll('button')].map(b => {
    const pad = parseInt((b.getAttribute('style') || '').replace(/[^0-9]/g, '') || '0', 10);
    const isDir = !!b.querySelector('.lucide-folder, .lucide-folder-open');
    const lines = b.innerText.split('\n').map(s => s.trim()).filter(Boolean);
    return {pad, dir: isDir, lines};
  });
  return JSON.stringify({ok: true, rows});
})()
"""

FIND_COLLAPSED = r"""
(() => {
  const lbl = [...document.querySelectorAll('p')].find(e => e.textContent.trim() === 'Package files');
  if (!lbl) return '[]';
  const list = lbl.closest('div').parentElement.querySelector('.space-y-1');
  if (!list) return '[]';
  const out = [];
  for (const b of list.querySelectorAll('button[aria-expanded="false"]')) {
    const r = b.getBoundingClientRect();
    out.push({x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2)});
  }
  return JSON.stringify(out);
})()
"""

TAB_RECT = r"""
(() => {
  const b = [...document.querySelectorAll('button[role=tab]')].find(e => e.textContent.trim() === 'Files');
  if (!b) return 'null';
  const r = b.getBoundingClientRect();
  return JSON.stringify({x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2),
    sel: b.getAttribute('aria-selected')});
})()
"""


def click(cdp, x, y):
    for t in ("mousePressed", "mouseReleased"):
        cdp.call("Input.dispatchMouseEvent",
                 {"type": t, "x": x, "y": y, "button": "left", "clickCount": 1})


def wait_prose(cdp, sid, timeout=20000):
    js = """new Promise(res => {
      const t0 = Date.now(), SID = %s;
      const tick = () => {
        const href = location.href || '';
        const list = [...document.querySelectorAll('.prose')];
        const el = list.sort((a, b) => b.innerText.length - a.innerText.length)[0];
        if (href.indexOf(SID) !== -1 && el && el.innerText.length > 400) return res('ok');
        if (Date.now() - t0 > %d) return res('timeout');
        setTimeout(tick, 300);
      };
      tick();
    })""" % (json.dumps(sid), timeout)
    return cdp.eval(js)


def wait_rows(cdp, timeout=9000):
    """等待 Package files 列表真正渲染出节点，避免抓到空面板。"""
    t0 = time.time()
    while time.time() - t0 < timeout / 1000:
        data = json.loads(cdp.eval(EXTRACT))
        if data.get("ok") and data.get("rows"):
            return data
        time.sleep(0.4)
    return json.loads(cdp.eval(EXTRACT))


def capture_one(cdp, sid):
    cdp.call("Page.navigate", {"url": f"https://biomni.phylo.bio/skills/{sid}"})
    if wait_prose(cdp, sid) != "ok":
        return {"ok": False, "reason": "prose-timeout"}
    rect = json.loads(cdp.eval(TAB_RECT))
    if not rect:
        return {"ok": False, "reason": "no-files-tab"}
    if rect["sel"] != "true":
        click(cdp, rect["x"], rect["y"])
        wait_rows(cdp)
    for _ in range(6):
        collapsed = json.loads(cdp.eval(FIND_COLLAPSED))
        if not collapsed:
            break
        for c in collapsed:
            click(cdp, c["x"], c["y"])
            time.sleep(0.25)
    time.sleep(0.4)
    data = json.loads(cdp.eval(EXTRACT))
    return data


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    args = ap.parse_args()

    catalog = {c["name"]: c["id"] for c in json.load(open(CATALOG, encoding="utf-8"))}
    known = set(re.findall(r'id: "([^"]+)"', open(INDEX, encoding="utf-8").read()))
    names = [n for n in catalog if n in known]
    print(f"限于本站技能: {len(names)} / 上游 {len(catalog)}")
    if not (args.all or args.limit):
        raise SystemExit("需要 --all 或 --limit N")
    if args.limit:
        names = names[: args.limit]

    os.makedirs(OUT, exist_ok=True)
    cdp = CDP()
    ok = empty = fail = 0
    try:
        for i, name in enumerate(names, 1):
            sid = catalog[name]
            try:
                data = capture_one(cdp, sid)
            except Exception as e:  # noqa: BLE001
                print(f"[{i}/{len(names)}] ERROR {name}: {str(e)[:80]}", file=sys.stderr)
                fail += 1
                continue
            if not data.get("ok"):
                print(f"[{i}/{len(names)}] FAIL  {name} {data.get('reason')}")
                fail += 1
                continue
            rows = data["rows"]
            json.dump({"skill": name, "skill_id": sid, "rows": rows},
                      open(os.path.join(OUT, f"{name}.json"), "w", encoding="utf-8"),
                      ensure_ascii=False, indent=1)
            files = sum(1 for r in rows if not r["dir"])
            if files:
                ok += 1
                print(f"[{i}/{len(names)}] ok    {files:>3} 文件 {name}")
            else:
                empty += 1
                print(f"[{i}/{len(names)}] empty       {name}")
            time.sleep(0.4)
    finally:
        cdp.close()
    print(f"\n汇总：有文件 {ok}，无文件 {empty}，失败 {fail}")


if __name__ == "__main__":
    main()
