"""从 _next chunk 中解析资源目录（/resources 页的数据源清单）。"""
import collections
import json
import re
import sys

PATH = "evidence/site-2026-12-10/raw/_next__static__chunks__7100-dfcd632c31c53891.js"

src = open(PATH, encoding="utf-8", errors="replace").read()

rows = []
for part in src.split('{name:"')[1:]:
    head = part[:600]
    if "dataSources:" not in head:
        continue
    name = part.split('"', 1)[0]

    def field(key: str) -> str | None:
        m = re.search(re.escape(key) + r':"([^"]*)"', head)
        return m.group(1) if m else None

    ds = re.search(r"dataSources:\[([^\]]*)\]", head)
    sources = [x.strip().strip('"') for x in (ds.group(1).split(",") if ds else []) if x.strip()]
    rows.append(
        {
            "name": name,
            "category": field("category"),
            "url": field("url"),
            "sources": sources,
            "datalake": field("datalakePath"),
            "api": field("apiUrl"),
        }
    )

print("资源条目:", len(rows))
print("分类分布:", collections.Counter(r["category"] for r in rows).most_common())
print("数据源组合:", collections.Counter(tuple(r["sources"]) for r in rows).most_common(8))
for r in rows[:8]:
    print("  ", r)
json.dump(rows, open("evidence/site-2026-12-10/resources-catalog.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
sys.exit(0)
