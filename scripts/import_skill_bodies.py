"""把 2026-11-07 采集的 app/pages 纯文本技能页还原为 markdown 正文并写入仓库。

背景：
  build_skills.py 依赖 HTML 抓取（<div class="prose">），但 98 页那批只留了 txt。
  txt 是 innerText 单行扁平文本，没有换行、没有 markdown 标记。
  本脚本做可控还原：剥离页面外壳 → 用已有 23 份权威正文提炼的标题词表切章节
  → 拆列表项 → 按句读断段。不编造任何正文内容。

用法：
  python scripts/import_skill_bodies.py --dry-run --limit 3 --show antibody-developability-humanization
  python scripts/import_skill_bodies.py --write
"""
import argparse
import json
import os
import re
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
INDEX = os.path.join(REPO, "src", "lib", "biomni", "skills-index.ts")
CONTENT = os.path.join(REPO, "src", "lib", "biomni", "skills-content.ts")
OUT_TS = os.path.join(REPO, "src", "lib", "biomni", "skills-content-imported.ts")
NAME_MAP = os.path.join(
    REPO,
    "docs", "biomni-rebuild", "biomni-deep-audit-20261108", "data", "skill-name-to-page.json",
)
DEFAULT_CAPTURE = (
    "D:/Bioserver/_wt/verified-20261110/docs/biomni-rebuild/"
    "biomni-full-audit-20261107/app/pages"
)

BODY_MARKER = re.compile(r"Main guidance loaded from the skill package\.\s*")

# 只在词表命中且满足边界条件时才当标题用；短且易混的词（Inputs/Outputs/Scope）不参与，
# 它们在正文里出现频率太高，误判比缺标题更伤。
HEADING_LEXICON = [
    "When to Use This Skill",
    "When NOT to Use This Skill",
    "Why This, Not The Obvious Thing (READ FIRST)",
    "Suggested Next Steps",
    "Clarification Questions",
    "Standard Workflow",
    "Critical Rules",
    "Data Sources & Licenses",
    "Data sources & licenses (attribution required)",
    "External Data Sources & Licenses",
    "Common Issues",
    "Resource Identity",
    "Report Packaging",
    "Reference files",
    "Related Skills",
    "Scientific caveats",
    "Evidence Tier",
    "Bundled files",
    "Quick Start (Example Data)",
    "Quick Start",
    "Installation",
    "Environment (verified BioAgent tools)",
    "Advanced tier: ternary-complex structural modeling (optional)",
]
HEADING_LEXICON.sort(key=len, reverse=True)

SENT_END = ".!?"
BULLETS = "\u2705\u274c"  # ✅ ❌
MAX_PARA = 240
ABBREV = {"al", "e.g", "i.e", "vs", "fig", "figs", "eq", "ref", "refs", "approx", "ca", "no"}


def load_index():
    src = open(INDEX, encoding="utf-8").read()
    entries = re.findall(r'\{\s*id: "([^"]+)",\s*name: "([^"]+)",(.*?)\n  \},', src, re.S)
    out = []
    for slug, name, tail in entries:
        m = re.search(r'detailId: "([0-9a-f]{32})"', tail)
        out.append({"slug": slug, "name": name, "detailId": m.group(1) if m else None})
    return out


def load_rich_ids():
    src = open(CONTENT, encoding="utf-8").read()
    return set(re.findall(r'^  "([0-9a-f]{32})":', src, re.M))


def extract_body(raw):
    m = BODY_MARKER.search(raw)
    if not m:
        return None
    return raw[m.end():].strip()


def split_bullets(text):
    """把行内的 ✅/❌ 项拆成列表行。"""
    if not any(b in text for b in BULLETS):
        return text
    parts = re.split(r"\s*(?=[\u2705\u274c])", text)
    out = []
    for p in parts:
        p = p.strip()
        if not p:
            continue
        if p[0] in BULLETS:
            out.append("- " + p)
        else:
            out.append(p)
    return "\n".join(out)


def insert_headings(text):
    """在词表命中处插入 ## 标题。

    判定条件（宁缺勿误）：
      - 大小写不敏感匹配词表（上游标题是句首大写，正文引用时可能小写）
      - 命中位置向前跳过空格后的字符必须是句末标点，或位于文首
      - 命中词后面必须紧跟空格（标题后接正文首句）
    """
    low = text.lower()
    marks = []
    for h in HEADING_LEXICON:
        hl = h.lower()
        start = 0
        while True:
            i = low.find(hl, start)
            if i < 0:
                break
            start = i + 1
            j = i - 1
            while j >= 0 and text[j] == " ":
                j -= 1
            if j >= 0 and text[j] not in ".!?:\n":
                continue
            after = text[i + len(h): i + len(h) + 1]
            if after and after != " ":
                continue
            marks.append((i, len(h)))
    if not marks:
        return text
    marks.sort()
    out, cursor = [], 0
    for i, ln in marks:
        if i < cursor:
            continue
        out.append(text[cursor:i])
        out.append("\n\n## " + text[i:i + ln].strip() + "\n\n")
        cursor = i + ln
        while cursor < len(text) and text[cursor] == " ":
            cursor += 1
    out.append(text[cursor:])
    return "".join(out)


def split_paragraphs(text):
    """按句末标点断段，单段不超过 MAX_PARA 字符；缩写点不断段。"""
    buf, out = [], []
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        buf.append(ch)
        if ch in SENT_END:
            nxt = text[i + 1] if i + 1 < n else ""
            if nxt in (" ", ""):
                cur = "".join(buf).strip()
                prev_word = re.findall(r"([A-Za-z.]+)\.$", cur)
                is_abbrev = bool(prev_word) and prev_word[-1].lower().lstrip(".") in ABBREV
                if len(cur) >= MAX_PARA and nxt == " " and not is_abbrev:
                    out.append(cur)
                    buf = []
                    i += 1
        i += 1
    tail = "".join(buf).strip()
    if tail:
        out.append(tail)
    return "\n\n".join(out)


def reconstruct(name, body):
    text = re.sub(r"\s+", " ", body).strip()
    text = split_bullets(text)
    text = insert_headings(text)
    text = split_paragraphs(text)
    # 标题前后多余空行收敛
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    return text


def update_index(mapping):
    """给新导入的技能补 detailId 字段（保持原有已导入条目不变）。"""
    src = open(INDEX, encoding="utf-8").read()
    added = 0
    for slug, h in mapping.items():
        pat = re.compile(
            r'(\{\s*id: "' + re.escape(slug) + r'",.*?)(\n  \},)', re.S
        )
        m = pat.search(src)
        if not m:
            print("WARN 未在 index 中找到:", slug, file=sys.stderr)
            continue
        block = m.group(1)
        if "detailId:" in block:
            continue
        src = src[: m.start()] + block + f'\n    detailId: "{h}",' + m.group(2) + src[m.end():]
        added += 1
    open(INDEX, "w", encoding="utf-8").write(src)
    print("index 补 detailId:", added)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--capture", default=DEFAULT_CAPTURE)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--show", default="", help="打印指定技能 slug 的还原结果")
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--write-index", action="store_true")
    args = ap.parse_args()

    skills = load_index()
    rich = load_rich_ids()
    name_map = json.load(open(NAME_MAP, encoding="utf-8"))
    have = {f.split("skills_skill_")[1].split("__")[0]
            for f in os.listdir(args.capture)
            if f.startswith("skills_skill_") and f.endswith(".txt")}

    pending, skipped = [], []
    for s in skills:
        if s["detailId"] in rich:
            continue
        page = name_map.get(s["slug"])
        if not page:
            skipped.append((s["slug"], "no-page-in-capture"))
            continue
        if page["id"] not in have:
            skipped.append((s["slug"], "no-txt-file"))
            continue
        pending.append({**s, "hash": page["id"], "chars": page["chars"]})

    pending.sort(key=lambda x: x["slug"])
    if args.limit:
        pending = pending[: args.limit]

    results = {}
    for p in pending:
        path = os.path.join(args.capture, f"skills_skill_{p['hash']}__section_marketplace.txt")
        raw = open(path, encoding="utf-8", errors="replace").read()
        body = extract_body(raw)
        if not body:
            skipped.append((p["slug"], "no-body-marker"))
            continue
        md = reconstruct(p["name"], body)
        results[p["hash"]] = {"slug": p["slug"], "name": p["name"], "markdown": md,
                              "raw_chars": len(body)}

    print(f"待导入 {len(results)} / 跳过 {len(skipped)}")
    lens = sorted(len(r["markdown"]) for r in results.values())
    if lens:
        print(f"还原后长度 min={lens[0]} median={lens[len(lens)//2]} max={lens[-1]}")
    heads = [len(re.findall(r"^## ", r["markdown"], re.M)) for r in results.values()]
    if heads:
        print(f"每篇命中标题数 min={min(heads)} median={sorted(heads)[len(heads)//2]} max={max(heads)}")

    if args.show:
        hit = [r for r in results.values() if r["slug"] == args.show]
        if hit:
            print("=" * 70)
            print(hit[0]["markdown"][:2500])
            print("=" * 70)
        else:
            print("未找到:", args.show, file=sys.stderr)

    for slug, why in skipped[:10]:
        print("SKIP", slug, why, file=sys.stderr)

    if not args.write:
        return

    manifest = os.path.join(REPO, "docs", "biomni-rebuild", "skill-content-20261112")
    os.makedirs(manifest, exist_ok=True)
    lines = [
        "/* 由 scripts/import_skill_bodies.py 从 2026-11-07 app/pages 纯文本采集还原，勿手改 */",
        "",
        "/** 仅纯文本采集可还原的正文；优先使用 skills-content.ts 的权威 markdown */",
        "export const SKILL_MARKDOWN_IMPORTED: Record<string, string> = {",
    ]
    for h, r in sorted(results.items()):
        lines.append(f'  {json.dumps(h)}: {json.dumps(r["markdown"], ensure_ascii=False)},')
    lines += ["};", "", "export function getImportedSkillMarkdown(id: string): string {",
              "  return SKILL_MARKDOWN_IMPORTED[id] ?? \"\";", "}", ""]
    open(OUT_TS, "w", encoding="utf-8").write("\n".join(lines))

    rows = [{"hash": h, "slug": r["slug"], "name": r["name"],
             "raw_chars": r["raw_chars"], "md_chars": len(r["markdown"]),
             "headings": len(re.findall(r"^## ", r["markdown"], re.M))}
            for h, r in sorted(results.items())]
    json.dump(rows, open(os.path.join(manifest, "imported-manifest.json"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)
    print("写入:", OUT_TS, len(results), "条")

    if args.write_index:
        update_index({r["slug"]: h for h, r in results.items()})


if __name__ == "__main__":
    main()
