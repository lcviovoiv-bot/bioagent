"""把采集到的文件树 JSON 合成 SkillPackageNode 结构，写入仓库。

输入：D:/Bioserver/_deepdive/capture-20261112/trees/*.json
      每行 {pad, dir, lines}，pad 是缩进像素（10 起，步进 14），lines 是显示文本行。
输出：src/lib/biomni/skill-packages-captured.ts
"""
import glob
import json
import os
import re
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TREES = "D:/Bioserver/_deepdive/capture-20261112/trees"
CATALOG = "D:/Bioserver/_deepdive/capture-20261112/skills-catalog.json"
OUT = os.path.join(REPO, "src", "lib", "biomni", "skill-packages-captured.ts")

SIZE_RE = re.compile(r"^\d+(\.\d+)?\s*[KMG]?B$")


def build(rows):
    """按缩进还原成树；返回顶层节点列表。"""
    root = []
    stack = []  # (depth, node)
    for r in rows:
        depth = max(0, round((r["pad"] - 10) / 14))
        lines = r["lines"]
        if not lines:
            continue
        name = lines[0]
        if r["dir"]:
            node = {"name": name, "kind": "dir", "path": name, "children": []}
        else:
            ext = ""
            size = ""
            if len(lines) >= 3:
                ext, size = lines[1], lines[2]
            elif len(lines) == 2:
                if SIZE_RE.match(lines[1]):
                    size = lines[1]
                else:
                    ext = lines[1]
            node = {"name": name, "kind": "file", "path": name}
            if ext:
                node["ext"] = ext
            if size:
                node["size"] = size
        while stack and stack[-1][0] >= depth:
            stack.pop()
        if stack:
            parent = stack[-1][1]
            node["path"] = parent["path"] + "/" + name
            parent["children"].append(node)
        else:
            root.append(node)
        if r["dir"]:
            stack.append((depth, node))
    return root


def main():
    catalog = {c["name"]: c["id"] for c in json.load(open(CATALOG, encoding="utf-8"))}
    files = sorted(glob.glob(os.path.join(TREES, "*.json")))
    out, stats = {}, []
    for f in files:
        d = json.load(open(f, encoding="utf-8"))
        name = d["skill"]
        nodes = build(d["rows"])
        if not nodes:
            continue
        out[name] = nodes
        flat = json.dumps(nodes)
        stats.append((name, flat.count('"kind": "file"'), flat.count('"kind": "dir"')))

    total_files = sum(s[1] for s in stats)
    print(f"技能 {len(out)} 个，文件 {total_files} 个，目录 {sum(s[2] for s in stats)} 个")
    single = [s[0] for s in stats if s[1] == 0]
    if single:
        print("无文件技能:", single[:6], file=sys.stderr)

    lines = [
        "/* 由 scripts/import_captured_trees.py 从上游 Files 页采集还原，勿手改 */",
        "import type { SkillPackageNode } from \"./skill-packages\";",
        "",
        "export const SKILL_PACKAGES_CAPTURED: Record<string, SkillPackageNode[]> = {",
    ]
    for name, nodes in sorted(out.items()):
        lines.append(f"  {json.dumps(name, ensure_ascii=False)}: {json.dumps(nodes, ensure_ascii=False)},")
    lines += ["};", ""]
    open(OUT, "w", encoding="utf-8").write("\n".join(lines))
    print("写入:", OUT)


if __name__ == "__main__":
    main()
