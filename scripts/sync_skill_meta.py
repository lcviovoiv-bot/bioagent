"""用上游快照同步 skills-index.ts 的 description。

只改 description。category 本地是人工可读标签（Experimental Design），上游是
snake_case（experimental_design），不做替换；updated 是采集日期标签也不动；
beta 已核对一致（脚本会顺带报告差异）。

写入前逐条打印 diff，默认 dry-run，加 --write 才落盘。
"""

from __future__ import annotations

import argparse
import json
import os
import re

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
INDEX = os.path.join(REPO, "src", "lib", "biomni", "skills-index.ts")
SNAPSHOT = "D:/Bioserver/_deepdive/capture-20261112/skills-full.json"

ENTRY = re.compile(
    r'(\{\s*id: "[^"]+",\s*name: "(?P<name>[^"]+)",\s*category: ".*?",\s*'
    r'description: ")(?P<desc>(?:[^"\\]|\\.)*)'
    r'(?P<tail>",\s*updated: "[^"]*",\s*enabled: \w+,)'
    r'(?P<beta>\s*beta: true,)?',
    re.S,
)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--write", action="store_true")
    args = ap.parse_args()

    data = json.load(open(SNAPSHOT, encoding="utf-8"))
    up = {s["name"]: s for s in data["skills"] if s.get("owner_type") == "system"}
    src = open(INDEX, encoding="utf-8").read()

    changes, beta_diff = [], []

    def repl(m: re.Match) -> str:
        name = m.group("name")
        u = up.get(name)
        if not u:
            return m.group(0)
        old = json.loads('"' + m.group("desc") + '"')
        new = (u.get("description") or "").strip()
        if bool(u.get("beta")) != bool(m.group("beta")):
            beta_diff.append((name, bool(m.group("beta")), bool(u.get("beta"))))
        if not new or new == old:
            return m.group(0)
        changes.append((name, old, new))
        return (
            m.group(1)
            + json.dumps(new, ensure_ascii=False)[1:-1]
            + m.group("tail")
            + (m.group("beta") or "")
        )

    out = ENTRY.sub(repl, src)

    print(f"description 变更 {len(changes)} 条")
    for name, o, n in changes:
        print(f"  - {name}\n      旧 {len(o):>4}字: {o[:88]}\n      新 {len(n):>4}字: {n[:88]}")
    print(f"beta 差异 {len(beta_diff)} 条" + (f": {beta_diff}" if beta_diff else "（无）"))

    if not args.write:
        print("\n[dry-run] 未写入；确认后加 --write")
        return
    if out == src:
        print("\n内容无变化，未写入")
        return
    open(INDEX, "w", encoding="utf-8").write(out)
    print(f"\n已写入 {INDEX}")


if __name__ == "__main__":
    main()
