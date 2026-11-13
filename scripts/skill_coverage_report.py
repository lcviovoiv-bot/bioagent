"""生成技能内容覆盖台账：每个技能一行，标注正文来源与文件树状态。

数据来源全部是仓库内的既有产物，不联网、不改任何文件：
  src/lib/biomni/skills-index.ts           技能清单（101 条）+ detailId
  src/lib/biomni/skills-content.ts         权威 markdown（HTML 抓取还原）
  src/lib/biomni/skills-content-imported.ts 纯文本采集还原
  docs/.../biomni-deep-audit-20261108/data/skill-pages.csv  11-08 抓取的 98 页索引

用法：python scripts/skill_coverage_report.py
输出：docs/biomni-rebuild/skill-content-20261112/COVERAGE.csv + 控制台汇总
"""
import csv
import json
import os
import re

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(REPO, "docs", "biomni-rebuild", "skill-content-20261112")
INDEX = os.path.join(REPO, "src", "lib", "biomni", "skills-index.ts")
CONTENT = os.path.join(REPO, "src", "lib", "biomni", "skills-content.ts")
IMPORTED = os.path.join(REPO, "src", "lib", "biomni", "skills-content-imported.ts")
CAPTURED = os.path.join(REPO, "src", "lib", "biomni", "skills-content-captured.ts")
SKILL_PAGES = os.path.join(
    REPO, "docs", "biomni-rebuild", "biomni-deep-audit-20261108", "data", "skill-pages.csv"
)

# 手工整理的 3 个流水线技能 + Files 页采集还原的清单
TREE_SKILLS = {"pipeline-from-analysis", "pipeline-module-author", "pipeline-hpc-validate"}
TREES_TS = os.path.join(REPO, "src", "lib", "biomni", "skill-packages-captured.ts")


def ids_in(path, pattern):
    src = open(path, encoding="utf-8").read()
    return set(re.findall(pattern, src, re.M))


def main():
    skills = re.findall(
        r'\{\s*id: "([^"]+)",\s*name: "([^"]+)",(.*?)\n  \},',
        open(INDEX, encoding="utf-8").read(),
        re.S,
    )
    rich = ids_in(CONTENT, r'^  "([0-9a-f]{32})":')
    imported = ids_in(IMPORTED, r'^  "([0-9a-f]{32})":') if os.path.exists(IMPORTED) else set()
    captured = ids_in(CAPTURED, r'^  "([0-9a-f]{32})":') if os.path.exists(CAPTURED) else set()
    trees = set(re.findall(r'^  "([^"]+)": \[', open(TREES_TS, encoding="utf-8").read(), re.M)) \
        if os.path.exists(TREES_TS) else set()
    pages = {r["skill_id"]: r for r in csv.DictReader(open(SKILL_PAGES, encoding="utf-8-sig"))}

    rows, tally = [], {}
    for slug, name, tail in skills:
        m = re.search(r'detailId: "([0-9a-f]{32})"', tail)
        hid = m.group(1) if m else ""
        if hid and hid in captured:
            source = "captured-html"
        elif hid and hid in rich:
            source = "rich-markdown"
        elif hid and hid in imported:
            source = "text-reconstructed"
        else:
            source = "empty"
        page = pages.get(hid) if hid else None
        chars = int(page["chars"]) if page and page["chars"].isdigit() else 0
        rows.append({
            "skill": slug,
            "detail_id": hid,
            "body_source": source,
            "capture_chars": chars,
            "file_tree": "yes" if (slug in TREE_SKILLS or slug in trees) else "no",
        })
        tally[source] = tally.get(source, 0) + 1

    os.makedirs(OUT_DIR, exist_ok=True)
    with open(os.path.join(OUT_DIR, "COVERAGE.csv"), "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)

    total = len(rows)
    trees = sum(1 for r in rows if r["file_tree"] == "yes")
    print(f"技能总数: {total}")
    for k in ("captured-html", "rich-markdown", "text-reconstructed", "empty"):
        print(f"  {k:<20} {tally.get(k, 0)}")
    print(f"文件树已导出: {trees} / {total}")
    print("台账:", os.path.join("docs", "biomni-rebuild", "skill-content-20261112", "COVERAGE.csv"))


if __name__ == "__main__":
    main()
