"""从抓取页面重建技能库数据（列表 91 张卡片 + 详情正文）。

输入：
  pages/ui__skills_rail.html   —— Skill Hub 列表（91 张卡片）
  pages/skills__skill_*.html   —— 技能详情页（有正文的）
输出：
  src/lib/biomni/skills-index.ts   元数据（列表页用，体积小）
  src/lib/biomni/skills-content.ts 正文 markdown（仅详情页服务端引用）
"""
import glob
import json
import os
import re
import html as H

BASE = "D:/Bioserver/_ui_capture/pages/"
OUT = "D:/Bioserver/biogenius-biomni-rebuild/src/lib/biomni/"


def strip_tags(s: str) -> str:
    s = re.sub(r"<br\s*/?>", "\n", s)
    s = re.sub(r"<[^>]+>", "", s)
    return H.unescape(s)


def inline(s: str) -> str:
    s = re.sub(r'<a[^>]*href="([^"]*)"[^>]*>(.*?)</a>',
               lambda m: f"[{strip_tags(m.group(2)).strip()}]({m.group(1)})", s, flags=re.S)
    s = re.sub(r"<strong[^>]*>(.*?)</strong>",
               lambda m: f"**{strip_tags(m.group(1)).strip()}**", s, flags=re.S)
    s = re.sub(r"<em[^>]*>(.*?)</em>",
               lambda m: f"*{strip_tags(m.group(1)).strip()}*", s, flags=re.S)
    s = re.sub(r"<code[^>]*>(.*?)</code>",
               lambda m: f"`{strip_tags(m.group(1)).strip()}`", s, flags=re.S)
    s = re.sub(r"<br\s*/?>", "\n", s)
    s = re.sub(r"<[^>]+>", "", s)
    return H.unescape(s)


def to_markdown(block: str) -> str:
    blocks = []

    def grab(m):
        code = re.sub(r"<[^>]+>", "", m.group(1))
        blocks.append(H.unescape(code).strip("\n"))
        return f"\n\n@@CODE{len(blocks) - 1}@@\n\n"

    block = re.sub(r"<pre[^>]*>(.*?)</pre>", grab, block, flags=re.S)

    def ul(m):
        items = re.findall(r"<li[^>]*>(.*?)</li>", m.group(1), flags=re.S)
        return "\n" + "\n".join("- " + re.sub(r"\s+", " ", inline(i)).strip() for i in items) + "\n\n"

    def ol(m):
        items = re.findall(r"<li[^>]*>(.*?)</li>", m.group(1), flags=re.S)
        return "\n" + "\n".join(
            f"{n}. " + re.sub(r"\s+", " ", inline(i)).strip() for n, i in enumerate(items, 1)
        ) + "\n\n"

    block = re.sub(r"<ul[^>]*>(.*?)</ul>", ul, block, flags=re.S)
    block = re.sub(r"<ol[^>]*>(.*?)</ol>", ol, block, flags=re.S)

    for tag, prefix in (("h1", "# "), ("h2", "## "), ("h3", "### "), ("h4", "#### ")):
        block = re.sub(
            rf"<{tag}[^>]*>(.*?)</{tag}>",
            lambda m, p=prefix: "\n\n" + p + re.sub(r"\s+", " ", inline(m.group(1))).strip() + "\n\n",
            block,
            flags=re.S,
        )

    block = re.sub(
        r"<p[^>]*>(.*?)</p>",
        lambda m: "\n\n" + re.sub(r"[ \t]+", " ", inline(m.group(1))).strip() + "\n\n",
        block,
        flags=re.S,
    )
    block = re.sub(r"<blockquote[^>]*>(.*?)</blockquote>",
                   lambda m: "\n\n> " + inline(m.group(1)).strip() + "\n\n", block, flags=re.S)
    block = re.sub(r"<hr[^>]*>", "\n\n---\n\n", block)
    block = re.sub(r"<[^>]+>", "", block)
    block = H.unescape(block)

    block = re.sub(r"@@CODE(\d+)@@", lambda m: "```\n" + blocks[int(m.group(1))] + "\n```", block)
    block = re.sub(r"\n{3,}", "\n\n", block)
    return block.strip()


# ── 1. 列表页 91 张卡片 ────────────────────────────────────────
rail = open(BASE + "ui__skills_rail.html", encoding="utf-8", errors="replace").read()
catalog = []
for art in re.findall(r"<article[^>]*>(.*?)</article>", rail, re.S):
    m = re.search(r"<h3[^>]*>(.*?)</h3>", art, re.S)
    name = strip_tags(m.group(1)).strip() if m else ""
    if not name:
        continue
    m = re.search(r'<p class="mt-1 text-\[10px\][^"]*">(.*?)</p>', art, re.S)
    category = strip_tags(m.group(1)).strip() if m else ""
    m = re.search(r'<p class="mt-4 line-clamp-3[^"]*">(.*?)</p>', art, re.S)
    desc = re.sub(r"\s+", " ", strip_tags(m.group(1))).strip() if m else ""
    m = re.search(r"<time[^>]*>(.*?)</time>", art, re.S)
    updated = strip_tags(m.group(1)).strip() if m else ""
    catalog.append({
        "name": name,
        "category": category,
        "description": desc,
        "updated": updated,
        "enabled": "Enabled" in art,
    })
print("catalog cards:", len(catalog))

# ── 2. 详情页正文 ─────────────────────────────────────────────
details = {}
for path in sorted(glob.glob(BASE + "skills__skill_*.html")):
    sid = os.path.basename(path)[len("skills__skill_"):-len(".html")]
    raw = open(path, encoding="utf-8", errors="replace").read()
    m = re.search(r'<h2[^>]*class="[^"]*text-3xl[^"]*"[^>]*>(.*?)</h2>', raw, re.S)
    name = strip_tags(m.group(1)).strip() if m else ""
    m = re.search(
        r"-content-overview.*?Primary markdown.*?<div class=\"prose[^\"]*\"[^>]*>(.*?)(?:</div>\s*</div>\s*</div>\s*</div>)",
        raw, re.S,
    )
    body = to_markdown(m.group(1)) if m else ""
    if not name or len(body) < 80:
        print("SKIP", sid[:12], "| name:", name[:32], "| md:", len(body))
        continue
    details[name] = {"id": sid, "markdown": body}
    print("OK  ", sid[:12], "|", name[:38], "| md:", len(body))

print("details with body:", len(details))

# ── 3. 生成 TS ────────────────────────────────────────────────
os.makedirs(OUT, exist_ok=True)
linked = 0
lines = [
    "/* 由 _ui_capture/build_skills.py 从抓取页面还原，勿手改 */",
    "",
    "export type BiomniSkillMeta = {",
    "  id: string;",
    "  name: string;",
    "  category: string;",
    "  description: string;",
    "  updated: string;",
    "  enabled: boolean;",
    "  /** 有正文抓取的技能才有 detailId（对应 skills-content.ts 的键） */",
    "  detailId?: string;",
    "};",
    "",
    "export const BIOMNI_SKILLS: BiomniSkillMeta[] = [",
]
for r in catalog:
    det = details.get(r["name"])
    if det:
        linked += 1
    lines.append("  {")
    lines.append(f'    id: {json.dumps(r["name"], ensure_ascii=False)},')
    lines.append(f'    name: {json.dumps(r["name"], ensure_ascii=False)},')
    lines.append(f'    category: {json.dumps(r["category"], ensure_ascii=False)},')
    lines.append(f'    description: {json.dumps(r["description"], ensure_ascii=False)},')
    lines.append(f'    updated: {json.dumps(r["updated"], ensure_ascii=False)},')
    lines.append(f'    enabled: {str(r["enabled"]).lower()},')
    if det:
        lines.append(f'    detailId: {json.dumps(det["id"])},')
    lines.append("  },")
lines += [
    "];",
    "",
    "export function getBiomniSkillMeta(id: string): BiomniSkillMeta | undefined {",
    "  return BIOMNI_SKILLS.find((s) => s.id === id);",
    "}",
    "",
    "export const SKILL_CATEGORIES: string[] = Array.from(",
    "  new Set(BIOMNI_SKILLS.map((s) => s.category).filter(Boolean)),",
    ").sort();",
]
open(OUT + "skills-index.ts", "w", encoding="utf-8").write("\n".join(lines))

body = [
    "/* 由 _ui_capture/build_skills.py 从抓取页面还原，勿手改 */",
    "",
    "export const SKILL_MARKDOWN: Record<string, string> = {",
]
for name, det in details.items():
    body.append(f'  {json.dumps(det["id"])}: {json.dumps(det["markdown"], ensure_ascii=False)},')
body += [
    "};",
    "",
    "export function getSkillMarkdown(id: string): string {",
    '  return SKILL_MARKDOWN[id] ?? "";',
    "}",
]
open(OUT + "skills-content.ts", "w", encoding="utf-8").write("\n".join(body))

print("linked detail/catalog:", linked, "/", len(catalog))
print("sizes:", os.path.getsize(OUT + "skills-index.ts"), os.path.getsize(OUT + "skills-content.ts"))
