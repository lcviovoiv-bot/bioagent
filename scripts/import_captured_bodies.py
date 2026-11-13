"""把 CDP 采集到 HTML 的技能详情页还原为 markdown 并写入仓库。

与 import_skill_bodies.py 的区别：那个是从 11-07 的单行纯文本做可控还原（结构靠推断），
这里是从上游真实渲染的 HTML 还原（标题/列表/代码块结构都是原始的）。

守恒校验：去代码块后的正文字符数，还原 / 原文 必须 ≥ 97%，否则该条只记录不写入。

用法：python scripts/import_captured_bodies.py [--min-keep 0.97]
"""
import argparse
import csv
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from skill_md import md_text_len, text_len, to_markdown  # noqa: E402

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CAP = "D:/Bioserver/_deepdive/capture-20261112"
OUT_TS = os.path.join(REPO, "src", "lib", "biomni", "skills-content-captured.ts")
INDEX = os.path.join(REPO, "src", "lib", "biomni", "skills-index.ts")
MANIFEST_DIR = os.path.join(REPO, "docs", "biomni-rebuild", "skill-content-20261112")


def update_index(pairs):
    """把 detailId 指到本次采集的 hash：已有则改值，没有则新增。"""
    src = open(INDEX, encoding="utf-8").read()
    changed = added = 0
    for slug, hid in pairs.items():
        pat = re.compile(r'(\{\s*id: "' + re.escape(slug) + r'",.*?)(\n  \},)', re.S)
        m = pat.search(src)
        if not m:
            print("WARN index 缺条目:", slug, file=sys.stderr)
            continue
        block = m.group(1)
        if re.search(r'detailId: "[0-9a-f]{32}"', block):
            if f'detailId: "{hid}"' in block:
                continue
            block = re.sub(r'detailId: "[0-9a-f]{32}"', f'detailId: "{hid}"', block)
            changed += 1
        else:
            block = block + f'\n    detailId: "{hid}",'
            added += 1
        src = src[: m.start()] + block + m.group(2) + src[m.end():]
    open(INDEX, "w", encoding="utf-8").write(src)
    print(f"index: 新增 {added}，改指 {changed}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--min-keep", type=float, default=0.97)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    catalog = {c["name"]: c["id"] for c in json.load(open(f"{CAP}/skills-catalog.json", encoding="utf-8"))}
    files = sorted(f for f in os.listdir(CAP) if f.endswith(".html"))
    rows, good, slug_of, bad = [], {}, {}, []
    for f in files:
        name = f[:-5]
        sid = catalog.get(name)
        if not sid:
            bad.append((name, "not-in-catalog", 0))
            continue
        hid = sid.replace("skill_", "")
        html = open(os.path.join(CAP, f), encoding="utf-8").read()
        md = to_markdown(html)
        src_len, md_len = text_len(html), md_text_len(md)
        keep = (md_len / src_len) if src_len else 0
        heads = len(re.findall(r"^#{1,4} ", md, re.M))
        codes = md.count("```") // 2
        rows.append([name, hid, len(md), heads, codes, f"{keep:.3f}"])
        if keep < args.min_keep or len(md) < 400:
            bad.append((name, f"low-keep:{keep:.3f}", len(md)))
            continue
        good[hid] = md
        slug_of[hid] = name

    print(f"转换 {len(files)} 篇：合格 {len(good)}，剔除 {len(bad)}")
    for n, why, ln in bad:
        print("  SKIP", n, why, ln)

    os.makedirs(MANIFEST_DIR, exist_ok=True)
    with open(os.path.join(MANIFEST_DIR, "captured-manifest.csv"), "w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["skill", "skill_id", "md_chars", "headings", "code_blocks", "keep_ratio"])
        w.writerows(rows)

    if args.dry_run:
        return

    lines = [
        "/* 由 scripts/import_captured_bodies.py 从上游 HTML 采集还原，勿手改 */",
        "",
        "export const SKILL_MARKDOWN_CAPTURED: Record<string, string> = {",
    ]
    for hid, md in sorted(good.items()):
        lines.append(f"  {json.dumps(hid)}: {json.dumps(md, ensure_ascii=False)},")
    lines += ["};", "", "export function getCapturedSkillMarkdown(id: string): string {",
              '  return SKILL_MARKDOWN_CAPTURED[id] ?? "";', "}", ""]
    open(OUT_TS, "w", encoding="utf-8").write("\n".join(lines))
    print("写入:", OUT_TS, len(good), "条")

    update_index({slug_of[h]: h for h in good})


if __name__ == "__main__":
    main()
