"""批量抓取技能包内文件正文（只读，接口直取，不点页面）。

两个接口：
  GET /v2/know-how/skills/<id>/files            → 文件清单 + total_size
  GET /v2/know-how/skills/<id>/files/<path>     → 文本正文（text/markdown 等）

只取文本类后缀，图片/二进制跳过并记录，避免把二进制塞进 JSON。
每个技能写一个 JSON 到 D:/Bioserver/_deepdive/capture-20261112/files/<skill>.json

用法：python scripts/capture_skill_files.py [--limit N]
"""
import argparse
import json
import os
import sys
import time

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
from cdp_capture_skills import CDP  # noqa: E402

CAP = "D:/Bioserver/_deepdive/capture-20261112"
OUT = os.path.join(CAP, "files")
CATALOG = os.path.join(CAP, "skills-catalog.json")
INDEX = os.path.join(REPO, "src", "lib", "biomni", "skills-index.ts")

TEXT_EXT = {"md", "markdown", "py", "r", "sh", "nf", "yml", "yaml", "json", "csv", "tsv",
            "txt", "cfg", "ini", "toml", "ts", "js", "sql", "html", "xml", "r", "rmd",
            "gitignore", "env", "groovy", "sbatch", "sif", "dockerfile"}

FETCH_ONE = r"""
(async () => {
  const base = 'https://api.phylo.bio/v2/know-how/skills/%s';
  const ext = %s;
  const r = await fetch(base + '/files', {credentials:'include', headers:{accept:'application/json'}});
  if (!r.ok) return JSON.stringify({ok:false, status:r.status});
  const j = await r.json();
  const files = Object.entries(j.files || {}).map(([p, v]) => ({path: p, size: v && v.size, type: v && v.type}));
  const paths = [];
  const skipped = [];
  for (const f of files) {
    const p = f.path || f.name || '';
    const e = (p.split('.').pop() || '').toLowerCase();
    if (!p) continue;
    if (ext.indexOf(e) === -1) { skipped.push(p); continue; }
    paths.push(p);
  }
  const out = [];
  let i = 0;
  const worker = async () => {
    while (i < paths.length) {
      const p = paths[i++];
      try {
        const rr = await fetch(base + '/files/' + p.split('/').map(encodeURIComponent).join('/'),
          {credentials:'include'});
        const txt = await rr.text();
        out.push({path: p, status: rr.status, chars: txt.length, text: rr.ok ? txt : ''});
      } catch (e) { out.push({path: p, status: 0, chars: 0, text: ''}); }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]);
  out.sort((a, b) => a.path.localeCompare(b.path));
  return JSON.stringify({ok:true, total_size: j.total_size, files: out, skipped: skipped});
})()
"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    args = ap.parse_args()

    catalog = {c["name"]: c["id"] for c in json.load(open(CATALOG, encoding="utf-8"))}
    known = set(__import__("re").findall(r'id: "([^"]+)"', open(INDEX, encoding="utf-8").read()))
    names = [n for n in catalog if n in known]
    if args.limit:
        names = names[: args.limit]

    os.makedirs(OUT, exist_ok=True)
    cdp = CDP()
    ok = fail = 0
    total_chars = 0
    try:
        for i, name in enumerate(names, 1):
            dst = os.path.join(OUT, f"{name}.json")
            if os.path.exists(dst):
                continue
            sid = catalog[name]
            try:
                raw = cdp.eval(FETCH_ONE % (sid, json.dumps(sorted(TEXT_EXT))))
                data = json.loads(raw)
            except Exception as e:  # noqa: BLE001
                print(f"[{i}/{len(names)}] ERROR {name}: {str(e)[:70]}", file=sys.stderr)
                fail += 1
                continue
            if not data.get("ok"):
                print(f"[{i}/{len(names)}] FAIL  {name} status={data.get('status')}")
                fail += 1
                continue
            data["skill"] = name
            json.dump(data, open(dst, "w", encoding="utf-8"), ensure_ascii=False)
            chars = sum(f["chars"] for f in data["files"])
            total_chars += chars
            ok += 1
            print(f"[{i}/{len(names)}] {len(data['files']):>3} 文件 {chars:>7}字 跳过{len(data['skipped']):>2}  {name}")
            time.sleep(0.2)
    finally:
        cdp.close()
    print(f"\n汇总：技能 {ok}，失败 {fail}，文本总量 {total_chars/1024:.0f} KB")


if __name__ == "__main__":
    main()
