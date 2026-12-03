"""把上游技能正文（SKILL.md）同步进仓库的正文表。

输入是 sync_upstream_skills.py 用过的同一份快照（skills.json，来自
/v2/know-how/all-skills 每个条目的 content 字段）。

正文存放位置（运行时 getSkillMarkdown 的取值顺序）：
  skills-content-captured.ts  >  skills-content.ts  >  skills-extra.ts（追加段）
本脚本就地改写条目所在的文件；仓库里没有的新正文追加进 captured。

为什么要"判定"而不是全量覆盖：
  captured 里的正文是从上游渲染页还原的，与 content 原文只差折行与空行；
  content.ts 里那批是更早的单行文本还原。全量覆盖会产出 1.4MB 纯噪声 diff。
  只在下列任一条件成立时替换该条正文：
    1. 仓库里没有这条正文（新技能，或此前只有目录项）；
    2. 二/三级小节集合不同（忽略 BioAgent/Biomni 品牌差异）；
    3. 篇幅比（上游字符数 / 本地字符数）落在 [0.87, 1.15] 之外。
  有 3 条正文带中文本地化尾段（触发条件/输入要求/方法步骤…），替换时整段保留。

用法：
  python scripts/sync_upstream_bodies.py --snapshot E:/_tmp/skill-sync --check
  python scripts/sync_upstream_bodies.py --snapshot E:/_tmp/skill-sync --write
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from normalize_product_name import map_prose  # noqa: E402

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIB = os.path.join(REPO, "src", "lib", "biomni")
FILES = ["skills-content-captured.ts", "skills-content.ts", "skills-extra.ts"]
INDEX = os.path.join(LIB, "skills-index.ts")

ENTRY = re.compile(r'^(  )"([0-9a-f]{32})": ("(?:[^"\\]|\\.)*")(,?)\s*$', re.M)
HEAD = re.compile(r"^#{2,3}\s+(.+)$", re.M)
CJK = re.compile(r"[\u4e00-\u9fff]")


class Table:
    """一个 key → 正文 的 TS 文件（只处理 `  "<32hex>": "…",` 这种行）。"""

    def __init__(self, path: str) -> None:
        self.path = path
        src = open(path, encoding="utf-8").read()
        m = re.search(r"export const \w+: Record<string, string> = \{", src)
        if not m:
            raise SystemExit(f"{path}: 找不到正文表声明")
        self.head = src[: m.end()]
        close = src.index("\n};\n", m.end())
        body = src[m.end():close]
        self.trailer = src[close:]
        self.entries = [(mm.group(2), json.loads(mm.group(3)), mm.group(0)) for mm in ENTRY.finditer(body)]
        if ENTRY.sub("", body).strip():
            raise SystemExit(f"{path}: 存在无法解析的行")
        self.values = {k: v for k, v, _raw in self.entries}

    def save(self, updates: dict[str, str]) -> None:
        out = [self.head]
        for key, value, _raw in self.entries:
            out.append(f'  "{key}": {json.dumps(updates.get(key, value), ensure_ascii=False)},')
        for key, text in updates.items():
            if key not in self.values:
                out.append(f'  "{key}": {json.dumps(text, ensure_ascii=False)},')
        open(self.path, "w", encoding="utf-8", newline="\n").write("\n".join(out) + "\n" + self.trailer)


def headings(text: str) -> list[str]:
    return [re.sub(r"\s+", " ", h).strip() for h in HEAD.findall(text)]


def chinese_tail(text: str) -> str:
    """取正文末尾那段中文本地化内容（从第一个中文标题起到结尾）。"""
    lines = text.split("\n")
    for i, line in enumerate(lines):
        if line.startswith("#") and CJK.search(line):
            return "\n".join(lines[i:]).strip()
    return ""


def material_diff(up: str, local: str) -> str | None:
    """返回变化原因；None 表示只是折行/空行差异，不必替换。"""
    if not local.strip():
        return "本地无正文"
    hu, hl = headings(up.replace("Biomni", "BioAgent")), headings(local.replace("Biomni", "BioAgent"))
    missing = [h for h in hu if h not in hl]
    extra = [h for h in hl if h not in hu]
    if missing or extra:
        bits = []
        if missing:
            bits.append(f"新增 {len(missing)} 节（如 {missing[0][:36]}）")
        if extra:
            bits.append(f"删去 {len(extra)} 节（如 {extra[0][:36]}）")
        return "；".join(bits)
    ratio = len(up) / max(len(local), 1)
    if ratio > 1.15:
        return f"篇幅 {ratio:.2f}×"
    if ratio < 0.87:
        return f"篇幅缩至 {ratio:.2f}×"
    return None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--snapshot", required=True)
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--check", action="store_true", help="只读预览（与默认行为一致）")
    args = ap.parse_args()

    skills = [s for s in json.load(open(os.path.join(args.snapshot, "skills.json"), encoding="utf-8"))
              if (s.get("content") or "").strip()]
    tables = [Table(os.path.join(LIB, name)) for name in FILES]
    where: dict[str, Table] = {}
    baseline: dict[str, str] = {}
    for table in tables:  # 后面的文件优先级更低，不要覆盖已有键
        for key, value in table.values.items():
            if key not in where:
                where[key] = table
                baseline[key] = value

    plan: list[tuple[str, str, Table, str, str]] = []  # name, key, table, reason, new_text
    skipped = 0
    for skill in skills:
        key = skill["id"].split("_", 1)[1]
        upstream, _n = map_prose(skill["content"])
        local = baseline.get(key, "")
        tail = chinese_tail(local)
        # 中文尾段是本仓库追加的本地化层，不参与"上游是否变了"的判定
        reason = material_diff(upstream, local.replace(tail, "") if tail else local)
        if reason is None:
            skipped += 1
            continue
        text = upstream
        if tail and tail not in text:
            text = f"{text.rstrip()}\n\n---\n\n{tail}\n"
            reason += "，保留中文尾段"
        plan.append((skill["name"], key, where.get(key, tables[0]), reason, text))

    orphan = [k for k in baseline if k not in {s["id"].split("_", 1)[1] for s in skills}]
    print(f"上游正文 {len(skills)} 条；一致跳过 {skipped} 条；待更新 {len(plan)} 条")
    for name, _key, table, reason, text in plan:
        old = baseline.get(_key, "")
        print(f"  {name:40s} {os.path.basename(table.path):28s} {reason:44s} {len(old):6d} → {len(text):6d}")
    if orphan:
        print(f"\n孤立正文（上游已无此技能，渲染不到）：{len(orphan)} 条")

    index_src = open(INDEX, encoding="utf-8").read()
    need_detail = []
    for name, key, _t, _r, _x in plan:
        m = re.search(r'\{\n    id: "' + re.escape(name) + r'",.*?\n  \},', index_src, re.S)
        if not m:
            print(f"  WARN index 缺条目：{name}", file=sys.stderr)
            continue
        if f'detailId: "{key}"' not in m.group(0):
            need_detail.append((name, key))
    if need_detail:
        print(f"\n需要补/改 detailId：{len(need_detail)} 条")
        for name, key in need_detail:
            print(f"  {name:40s} → {key}")

    if not args.write:
        print("\n未写入；确认后加 --write")
        return

    by_table: dict[str, dict[str, str]] = {}
    for _name, key, table, _r, text in plan:
        by_table.setdefault(table.path, {})[key] = text
    for table in tables:
        if table.path in by_table:
            table.save(by_table[table.path])

    for name, key in need_detail:
        m = re.search(r'(\{\n    id: "' + re.escape(name) + r'",.*?)(\n  \},)', index_src, re.S)
        block = m.group(1)
        if re.search(r'detailId: "[0-9a-f]{32}"', block):
            block = re.sub(r'detailId: "[0-9a-f]{32}"', f'detailId: "{key}"', block)
        else:
            block = f'{block}\n    detailId: "{key}",'
        index_src = index_src[: m.start()] + block + m.group(2) + index_src[m.end():]
    if need_detail:
        open(INDEX, "w", encoding="utf-8", newline="\n").write(index_src)

    print(f"\n已写入 {len(plan)} 条正文、{len(need_detail)} 个 detailId")


if __name__ == "__main__":
    main()
