"""抓取上游产品面的快照（只读、无导航，纯接口）。

与技能正文/文件树不同，这些是"产品元数据"层：更新日志、特性开关、可用应用、技能元信息。
全部用页面上下文 fetch，凭据不出浏览器。

用法：python scripts/capture_catalog_snapshot.py
输出：D:/Bioserver/_deepdive/capture-20261112/snapshot/*.json
"""
import json
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "scripts"))
from cdp_capture_skills import CDP  # noqa: E402

OUT = "D:/Bioserver/_deepdive/capture-20261112/snapshot"

ENDPOINTS = {
    "skills_full": "/v2/know-how/all-skills?include_user=true",
    "changelogs": "/v2/changelogs/latest",
    "changelogs_20": "/v2/changelogs/latest?limit=20",
    "flags": "/v2/flags",
    "apps_available": "/v2/apps/available",
    "public_notice": "/v2/public-platform-notice",
}
# 候选路径：只探测是否存在，404 如实记录
PROBES = ["/v2/pipelines", "/v2/know-how/pipelines", "/v2/modules", "/v2/know-how/modules",
          "/v2/catalog/modules", "/v2/know-how/catalog"]


def fetch_json(cdp, path):
    js = """(async()=>{
      try{
        const r = await fetch('https://api.phylo.bio%s', {credentials:'include',
          headers:{accept:'application/json'}});
        const t = await r.text();
        return JSON.stringify({status:r.status, body:t});
      }catch(e){ return JSON.stringify({status:0, body:String(e)}); }
    })()""" % path
    return json.loads(cdp.eval(js))


def main():
    os.makedirs(OUT, exist_ok=True)
    cdp = CDP()
    report = []
    try:
        for name, path in ENDPOINTS.items():
            r = fetch_json(cdp, path)
            try:
                payload = json.loads(r["body"])
            except Exception:  # noqa: BLE001
                payload = None
            size = len(r["body"])
            if payload is not None:
                json.dump(payload, open(os.path.join(OUT, f"{name}.json"), "w", encoding="utf-8"),
                          ensure_ascii=False, indent=1)
            report.append((name, path, r["status"], size))
            print(f"{r['status']:>3}  {size:>8}B  {name}")

        print("\n候选路径探测：")
        for p in PROBES:
            r = fetch_json(cdp, p)
            print(f"{r['status']:>3}  {r['body'][:80]!r}  {p}")
    finally:
        cdp.close()


if __name__ == "__main__":
    main()
