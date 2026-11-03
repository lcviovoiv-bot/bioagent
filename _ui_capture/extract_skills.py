"""把抓到的全部 skill 详情页还原成两份数据：
  - src/lib/biomni/skills-index.ts   仅元数据（列表页用，体积小）
  - src/lib/biomni/skills-content.ts 正文 markdown（仅详情页服务端引用）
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


items = []
for path in sorted(glob.glob(BASE + "skills__skill_*.html")):
    sid = os.path.basename(path)[len("skills__skill_"):-len(".html")]
    raw = open(path, encoding="utf-8", errors="replace").read()

    name = ""
    m = re.search(r"<h2[^>]*class=\"[^\"]*text-3xl[^\"]*\"[^>]*>(.*?)</h2>", raw, re.S)
    if m:
        name = strip_tags(m.group(1)).strip()

    desc = ""
    m = re.search(
        r"<div class=\"mt-4 max-w-4xl\">\s*<div class=\"prose[^\"]*\"[^>]*>(.*?)</div>\s*</div>",
        raw, re.S,
    )
    if m:
        desc = re.sub(r"\s+", " ", inline(m.group(1))).strip()

    tags = []
    for tm in re.finditer(
        r'class="rounded-md border border-black/10 bg-background px-2\.5 py-1 text-xs text-muted-foreground"[^>]*>(.*?)</span>',
        raw, re.S,
    ):
        t = strip_tags(tm.group(1)).strip()
        if t and t not in tags:
            tags.append(t)

    body = ""
    m = re.search(
        r"-content-overview.*?Primary markdown.*?<div class=\"prose[^\"]*\"[^>]*>(.*?)(?:</div>\s*</div>\s*</div>\s*</div>)",
        raw, re.S,
    )
    if m:
        body = to_markdown(m.group(1))

    if not name or len(body) < 80:
        print("SKIP", sid, "| name:", name, "| md:", len(body))
        continue

    items.append({
        "id": sid,
        "name": name,
        "beta": ">Beta<" in raw,
        "enabled": ">Enabled<" in raw,
        "description": desc,
        "tags": tags,
        "markdown": body,
    })
    print("OK  ", sid[:12], "|", name[:38], "| md:", len(body))

print("total skills:", len(items))

os.makedirs(OUT, exist_ok=True)

# ── 列表索引（无正文） ─────────────────────────────────────────
idx = []
idx.append("/* 由 _ui_capture/extract_skills.py 从抓取页面还原，勿手改 */")
idx.append("")
idx.append("export type BiomniSkillMeta = {")
idx.append("  id: string;")
idx.append("  name: string;")
idx.append("  beta: boolean;")
idx.append("  enabled: boolean;")
idx.append("  description: string;")
idx.append("  tags: string[];")
idx.append("};")
idx.append("")
idx.append("export const BIOMNI_SKILLS: BiomniSkillMeta[] = [")
for it in items:
    idx.append("  {")
    idx.append(f'    id: {json.dumps(it["id"])},')
    idx.append(f'    name: {json.dumps(it["name"], ensure_ascii=False)},')
    idx.append(f'    beta: {str(it["beta"]).lower()},')
    idx.append(f'    enabled: {str(it["enabled"]).lower()},')
    idx.append(f'    description: {json.dumps(it["description"], ensure_ascii=False)},')
    idx.append(f'    tags: {json.dumps(it["tags"], ensure_ascii=False)},')
    idx.append("  },")
idx.append("];")
idx.append("")
idx.append("export function getBiomniSkillMeta(id: string): BiomniSkillMeta | undefined {")
idx.append("  return BIOMNI_SKILLS.find((s) => s.id === id);")
idx.append("}")
open(OUT + "skills-index.ts", "w", encoding="utf-8").write("\n".join(idx))

# ── 正文（仅详情页服务端 import） ───────────────────────────────
body = []
body.append("/* 由 _ui_capture/extract_skills.py 从抓取页面还原，勿手改 */")
body.append("")
body.append("export const SKILL_MARKDOWN: Record<string, string> = {")
for it in items:
    body.append(f'  {json.dumps(it["id"])}: {json.dumps(it["markdown"], ensure_ascii=False)},')
body.append("};")
body.append("")
body.append("export function getSkillMarkdown(id: string): string {")
body.append('  return SKILL_MARKDOWN[id] ?? "";')
body.append("}")
open(OUT + "skills-content.ts", "w", encoding="utf-8").write("\n".join(body))

print("index:", os.path.getsize(OUT + "skills-index.ts"), "content:", os.path.getsize(OUT + "skills-content.ts"))
