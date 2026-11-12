"""把产品名统一为 BioAgent（上游现名 Biomni，本站按既有约定用 BioAgent）。

仓库里已经有同样的约定：`src/app/blog/[slug]/page.tsx` 用
`.replace(/Biomni/g, "BioAgent")` 做展示层替换。这里把数据层也一次性对齐，
避免"界面叫 BioAgent、正文叫 Biomni"的割裂。

替换规则（保守）：
- 只替换独立的 `Biomni`（\\b 边界），不动小写 `biomni`——那是 Python 包名、
  CLI 名和路径，改了会破坏可执行性。
- 不匹配 `Biomni*` 这类前缀标识符（已核对：全库 0 处）。
- Markdown 正文跳过围栏代码块与行内代码。
- 包内源码/数据文件整体替换：已确认没有 Biomni 前缀的标识符，出现处均为文案或注释。

默认 dry-run，加 --write 落盘。
"""

from __future__ import annotations

import argparse
import glob
import json
import os
import re

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

INDEX = os.path.join(REPO, "src", "lib", "biomni", "skills-index.ts")
BODIES = [
    os.path.join(REPO, "src", "lib", "biomni", "skills-content-captured.ts"),
    os.path.join(REPO, "src", "lib", "biomni", "skills-content.ts"),
    os.path.join(REPO, "src", "lib", "biomni", "skills-extra.ts"),
]
PKG_GLOB = os.path.join(REPO, "public", "skill-files", "*.json")

WORD = re.compile(r"\bBiomni\b")
MISSING_SPACE = re.compile(r"(?<=[a-z])Biomni\b")
MISSING_SPACE_AFTER = re.compile(r"\bBiomni(?=[A-Z][a-z])")
CODE_FENCE = re.compile(r"```.*?```", re.S)
INLINE_CODE = re.compile(r"`[^`\n]*`")


def map_prose(text: str) -> tuple[str, int]:
    """只替换代码区之外的 Biomni。

    逐行扫描围栏，不用正则配对——围栏数为奇数时正则会整体错位，
    把正文当成代码保护起来（实测漏掉 3 处）。
    """
    out: list[str] = []
    in_fence = False
    total = 0

    for line in text.split("\n"):
        if line.lstrip().startswith("```"):
            in_fence = not in_fence
            out.append(line)
            continue
        if in_fence or "Biomni" not in line:
            out.append(line)
            continue

        # 行内代码按反引号成对切分：奇数段落是代码，偶数段落是正文
        parts = line.split("`")
        for i, seg in enumerate(parts):
            if i % 2 == 0 and "Biomni" in seg:
                # 采集时 innerText 拼接会吃掉空格（如 "yesBiomni"、"BiomniNeed"），一并修掉
                seg, k0 = MISSING_SPACE.subn(" BioAgent", seg)
                seg, k1 = MISSING_SPACE_AFTER.subn("BioAgent ", seg)
                total += k0 + k1
                total += len(WORD.findall(seg))
                parts[i] = WORD.sub("BioAgent", seg)
        out.append("`".join(parts))

    return "\n".join(out), total


def map_all(text: str) -> tuple[str, int]:
    n = len(WORD.findall(text))
    return WORD.sub("BioAgent", text), n


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--write", action="store_true")
    args = ap.parse_args()

    plan: list[tuple[str, str, int, str]] = []  # (path, old, count, new)

    # 索引：只有 description 里出现，整段替换即可
    old = open(INDEX, encoding="utf-8").read()
    new, n = map_all(old)
    if n:
        plan.append((INDEX, old, n, new))

    # 正文：逐条解码后再处理，避免把 TS 里的转义 \n 当成真实换行
    for path in BODIES:
        old = open(path, encoding="utf-8").read()
        count = 0

        def repl(m: re.Match) -> str:
            nonlocal count
            text = json.loads(m.group(2))
            mapped, k = map_prose(text)
            count += k
            if not k:
                return m.group(0)
            return f'{m.group(1)}{json.dumps(mapped, ensure_ascii=False)}{m.group(3)}'

        new = re.sub(r'^(  "[0-9a-f]{32}": )("(?:[^"\\]|\\.)*")(,\s*)$',
                     repl, old, flags=re.M)
        if count:
            plan.append((path, old, count, new))

    for path in sorted(glob.glob(PKG_GLOB)):
        raw = open(path, encoding="utf-8").read()
        data = json.loads(raw)
        changed = 0
        for rel, item in (data.get("files") or {}).items():
            text = item.get("text")
            if not isinstance(text, str) or "Biomni" not in text:
                continue
            if rel.lower().endswith(".md"):
                item["text"], k = map_prose(text)
            else:
                item["text"], k = map_all(text)
            changed += k
        if changed:
            new = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
            plan.append((path, raw, changed, new))

    total = sum(p[2] for p in plan)
    print(f"{'[dry-run] ' if not args.write else ''}待替换 {total} 处，涉及 {len(plan)} 个文件")
    for path, _old, n, _new in plan[:6]:
        print(f"  {n:>4}  {os.path.relpath(path, REPO)}")
    if len(plan) > 6:
        print(f"  …… 其余 {len(plan) - 6} 个文件")

    if not args.write:
        print("\n未写入；确认后加 --write")
        return

    for path, old, _n, new in plan:
        if new == old:
            continue
        with open(path, "w", encoding="utf-8", newline="") as f:
            f.write(new)
    print(f"\n已写入 {len(plan)} 个文件")


if __name__ == "__main__":
    main()
