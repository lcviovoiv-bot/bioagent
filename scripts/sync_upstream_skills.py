"""把上游 biomni 技能目录同步进本仓（离线、幂等、可回滚）。

上游三类真相源（只读接口，均需登录态 cookie）：
  GET /v2/know-how/all-skills?include_user=true   → 目录（owner_type=system 即官方技能）
  GET /v2/know-how/skills/<id>                    → 元数据 + content（SKILL.md 正文）+ supporting_files
  GET /v2/know-how/skills/<id>/files/<path>       → 单个支持文件正文

本脚本不联网，只吃一份快照目录：

  <snapshot>/
    skills.json        # 官方技能详情数组（上面第二个接口的返回值）
    files.json         # 可选：{"<skill>/<path>": "<text>"} 支持文件正文缓存

用法：
  python scripts/sync_upstream_skills.py --snapshot E:/_tmp/skill-sync --check
  python scripts/sync_upstream_skills.py --snapshot E:/_tmp/skill-sync --write

落地三处：
  1. src/lib/biomni/skills-index.ts            —— 目录元数据（id/name/category/beta/description/updated）
  2. src/lib/biomni/skill-packages-captured.ts —— 每个技能的文件树
  3. public/skill-files/<skill>.json           —— 文本文件正文

口径（与既有实现一致，勿"顺手改"）：
  - 上游 category 是 snake_case，本地历史上是人工可读标签（Experimental Design），
    **不替换**；只有上游出现了本地没有的新分类才新增映射。
  - 上游产品名 "Biomni" 在正文/描述里指代我们的产品，落盘时统一成 "BioAgent"；
    "Phylo" 品牌措辞保持原样（渲染层 adaptSkillBranding 处理）。
  - updated 是展示字符串，统一按上游 updated_at 的日期写成 "Last updated 2026年12月1日"。

本站增量（**默认永不删除**）：
  - 目录里上游没有的技能（本站自建，如 literature-preclinical）默认保留；
    确需下线要显式 `--prune`，且会逐条打印被删的名字。
  - 包内「本地有、上游没有」的文件（如 contract.json / references/contract.md /
    scripts/run_skill.py 这套契约执行器）一律保留，只报 `=` 行，不静默删。
  - 上游某技能 `supporting_files` 返回空时，**不动本地包**：接口为空可能是抓取缺口
    （12-01 那批 literature-review / omics-dataset-retrieval / variant-calling 就是这样），
    按"上游无文件"处理会连整包一起删掉。
"""

from __future__ import annotations

import argparse
import glob
import json
import os
import re
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
INDEX = os.path.join(REPO, "src", "lib", "biomni", "skills-index.ts")
PACKAGES = os.path.join(REPO, "src", "lib", "biomni", "skill-packages-captured.ts")
SKILL_FILES = os.path.join(REPO, "public", "skill-files")

TEXT_EXT = {
    "md", "markdown", "py", "r", "sh", "nf", "yml", "yaml", "json", "csv", "tsv",
    "txt", "cfg", "ini", "toml", "ts", "js", "sql", "html", "xml", "rmd", "rmarkdown",
    "gitignore", "env", "groovy", "sbatch", "sif", "dockerfile", "jsonl",
}
# 说明：.ipynb / .bib / .pdf / .pkl 不进正文缓存（体积大、预览无意义），
# 只在文件树里出现，与既有 100 个包的 skipped 口径一致。

# 本地可读分类 ← 上游 snake_case。上游新增分类时才需要补。
CATEGORY_ZH = {
    "drug_discovery": "Drug Discovery",
    "molecular_design": "Molecular Design",
    "transcriptomics": "Transcriptomics",
    "genomics_genetics": "Genomics & Genetics",
    "epigenomics": "Epigenomics",
    "multi_omics": "Multi-Omics",
    "functional_genomics": "Functional Genomics",
    "functional_analysis": "Functional Analysis",
    "proteomics_metabolomics": "Proteomics & Metabolomics",
    "experimental_design": "Experimental Design",
    "data_analysis": "Data Analysis",
    "data_discovery": "Data Discovery",
    "literature": "Literature",
    "integration": "Integration",
    "general": "General",
}

CN_DATE = "Last updated {y}年{m}月{d}日"


def brand(text: str) -> str:
    """上游产品名 → 本地产品名。Biomni 是上游开源项目名，正文里指代产品。"""
    return text.replace("Biomni", "BioAgent")


def cn_date(iso: str) -> str:
    y, m, d = iso[:10].split("-")
    return CN_DATE.format(y=y, m=int(m), d=int(d))


# ---------- 读 ----------

def load_snapshot(path: str) -> list[dict]:
    with open(os.path.join(path, "skills.json"), encoding="utf-8") as fh:
        data = json.load(fh)
    return [s for s in data if s.get("owner_type") == "system"]


def load_file_cache(path: str) -> dict[str, str]:
    p = os.path.join(path, "files.json")
    if not os.path.exists(p):
        return {}
    with open(p, encoding="utf-8") as fh:
        return json.load(fh)


def parse_index(src: str) -> tuple[str, list[str], str]:
    """返回 (前缀, 条目原文块列表, 后缀)。块含尾随 '  },\\n'。"""
    head, sep, rest = src.partition("BIOAGENT_SKILLS: BioAgentSkillMeta[] = [\n")
    if not sep:
        raise SystemExit("skills-index.ts 结构变了：找不到 BIOAGENT_SKILLS 数组")
    end = rest.index("\n];\n")
    body, tail = rest[: end + 1], rest[end + 1 :]
    blocks = re.findall(r"  \{\n(?:.*?\n)*?  \},\n", body)
    return head + sep, blocks, tail


def field(block: str, key: str) -> str | None:
    m = re.search(rf'\n    {key}: "((?:[^"\\]|\\.)*)",', block)
    return json.loads('"' + m.group(1) + '"') if m else None


def render_entry(meta: dict) -> str:
    lines = ["  {", f'    id: "{meta["id"]}",', f'    name: "{meta["name"]}",']
    if meta.get("category"):
        lines.append(f'    category: "{meta["category"]}",')
    if meta.get("beta"):
        lines.append("    beta: true,")
    desc = json.dumps(meta["description"], ensure_ascii=False)
    lines.append(f"    description: {desc},")
    lines.append(f'    updated: "{meta["updated"]}",')
    lines.append(f'    enabled: {"true" if meta.get("enabled", True) else "false"},')
    if meta.get("detailId"):
        lines.append(f'    detailId: "{meta["detailId"]}",')
    lines.append("  },\n")
    return "\n".join(lines[:-1]) + "\n" + lines[-1]


# ---------- 目录 ----------

def sync_index(skills: list[dict], write: bool, prune: bool = False) -> list[str]:
    src = open(INDEX, encoding="utf-8").read()
    head, blocks, tail = parse_index(src)
    by_name = {s["name"]: s for s in skills}
    out: list[str] = []
    log: list[str] = []
    seen: set[str] = set()

    for block in blocks:
        name = field(block, "name")
        up = by_name.get(name or "")
        if up is None:
            if not prune:
                # 上游没有 ≠ 该下线：本站自建技能（literature-preclinical）也走这条。
                log.append(f"  ? {name}：上游目录里没有，本地保留（需 --prune 才删）")
                out.append(block)
                continue
            log.append(f"  - 移除 {name}（按 --prune 删除）")
            continue
        seen.add(name or "")
        meta = {
            "id": field(block, "id"),
            "name": name,
            "category": field(block, "category"),
            "beta": bool(up.get("beta")),
            "description": brand(up["description"].strip()),
            "updated": cn_date(up["updated_at"]),
            "enabled": "enabled" in block and "enabled: true" in block,
            "detailId": (re.search(r'detailId: "([^"]+)"', block) or [None, None])[1],
        }
        old_desc = field(block, "description")
        if old_desc != meta["description"]:
            log.append(f"  ~ 描述 {name}")
        out.append(render_entry(meta))

    for up in skills:
        if up["name"] in seen:
            continue
        log.append(f"  + 新增 {up['name']}")
        out.append(
            render_entry(
                {
                    "id": up["name"],
                    "name": up["name"],
                    "category": CATEGORY_ZH.get(up["category"], "General"),
                    "beta": bool(up.get("beta")),
                    "description": brand(up["description"].strip()),
                    "updated": cn_date(up["updated_at"]),
                    "enabled": True,
                    "detailId": up["id"].split("_", 1)[1],
                }
            )
        )

    if write:
        with open(INDEX, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(head + "".join(out) + tail)
    return log


# ---------- 文件树 ----------

def human(size: int) -> str:
    if size >= 1024 * 1024:
        return f"{size / 1024 / 1024:.1f} MB"
    if size >= 1024:
        return f"{size / 1024:.1f} KB"
    return f"{size} B"


def build_tree(files: dict[str, dict]) -> list[dict]:
    root: dict = {}
    for path, meta in sorted(files.items()):
        parts = path.split("/")
        node = root
        for part in parts[:-1]:
            node = node.setdefault(part, {"__dir__": True, "__kids__": {}})["__kids__"]
        node[parts[-1]] = {"__dir__": False, "size": meta.get("size", 0)}

    def walk(kids: dict, prefix: str) -> list[dict]:
        out = []
        for name in sorted(kids, key=lambda n: (not kids[n].get("__dir__"), n.lower())):
            item = kids[name]
            path = f"{prefix}{name}"
            if item.get("__dir__"):
                out.append(
                    {"name": name, "kind": "dir", "path": path, "children": walk(item["__kids__"], path + "/")}
                )
            else:
                ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
                entry = {"name": name, "kind": "file", "path": path}
                if ext:
                    entry["ext"] = ext
                entry["size"] = human(item["size"])
                out.append(entry)
        return out

    return walk(root, "")


def sync_packages(skills: list[dict], write: bool) -> list[str]:
    """文件树 = 磁盘包内文本文件（含本站增量）∪ 上游声明的非文本文件。

    以磁盘包为准而不是纯上游 `supporting_files`：后者为空时（接口缺口）会把
    整个树连同本站增量文件一起抹掉。文本文件体积按落盘 utf-8 字节算，
    与 `_meta.bytes` 一致；非文本文件（.ipynb/.bib/…）只能取上游给的 size。
    """
    log = []
    body: dict[str, dict[str, int]] = {}
    for p in sorted(glob.glob(os.path.join(SKILL_FILES, "*.json"))):
        name = os.path.basename(p)[:-5]
        files = json.load(open(p, encoding="utf-8")).get("files") or {}
        body[name] = {k: len(v["text"].encode("utf-8")) for k, v in files.items()}
    for s in skills:
        up = s.get("supporting_files") or {}
        if not up:
            if s["name"] in body:
                log.append(f"  = {s['name']}：上游未返回文件清单，沿用本地 {len(body[s['name']])} 个文件")
            else:
                log.append(f"  = {s['name']}：上游与本地上游都没有文件（仅 SKILL.md），跳过树")
            continue
        slot = body.setdefault(s["name"], {})
        for path, meta in up.items():
            slot.setdefault(path, int(meta.get("size") or 0))

    trees = {name: build_tree({p: {"size": sz} for p, sz in files.items()}) for name, files in body.items() if files}
    text = (
        "/* 由 scripts/sync_upstream_skills.py 从上游 Files 页接口还原，勿手改 */\n"
        'import type { SkillPackageNode } from "./skill-packages";\n\n'
        "export const SKILL_PACKAGES_CAPTURED: Record<string, SkillPackageNode[]> = {\n"
        + "".join(f'  {json.dumps(k)}: {json.dumps(v, ensure_ascii=False, separators=(",", ":"))},\n' for k, v in trees.items())
        + "};\n"
    )
    if write:
        with open(PACKAGES, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
    log.append(f"  文件树：{len(trees)} 个技能")
    return log


# ---------- 包内正文 ----------

KEY_ORDER = ("id", "entrypoint", "status", "files", "owner", "org_visibility", "_meta")


def dump_package(rec: dict, dst: str) -> None:
    """按仓里既有格式落盘：indent=1、字段顺序固定、行尾 LF。

    包 JSON 不只是 files：`id/entrypoint/status/owner/org_visibility` 是详情页
    与下发链路要读的字段，重建时丢一个就少一块能力。
    """
    ordered = {k: rec[k] for k in KEY_ORDER if k in rec}
    ordered.update({k: v for k, v in rec.items() if k not in ordered})
    with open(dst, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(ordered, fh, ensure_ascii=False, indent=1)
        fh.write("\n")


def sync_skill_files(skills: list[dict], cache: dict[str, str], write: bool) -> list[str]:
    """按上游更新正文；「本地有、上游没有」的文件一律保留，不删。

    这是本站增量的落点：contract.json / references/contract.md / scripts/run_skill.py
    这三件是本站自己写的契约执行器，上游永远不会返回，删掉等于砍功能。
    """
    log = []
    for s in skills:
        name = s["name"]
        files = {p: m for p, m in (s.get("supporting_files") or {}).items() if p.rsplit(".", 1)[-1].lower() in TEXT_EXT}
        dst = os.path.join(SKILL_FILES, f"{name}.json")
        record: dict = {}
        if os.path.exists(dst):
            record = json.load(open(dst, encoding="utf-8"))
        current = record.get("files") or {}
        if not files:
            if current:
                log.append(f"  = {name}：上游未返回文本文件，保留本地 {len(current)} 个（不做任何删改）")
            continue
        merged, changed = dict(current), []
        for path in files:
            key = f"{name}/{path}"
            text = cache.get(key)
            if text is None:
                if path in current:
                    continue
                log.append(f"  ! {name}/{path}：缺正文缓存，保留旧值")
                continue
            text = brand(text)
            if current.get(path, {}).get("text") != text:
                merged[path] = {"chars": len(text), "text": text}
                changed.append(("~" if path in current else "+", path))
        local_only = sorted(p for p in merged if p not in files)
        if local_only:
            log.append(f"  = {name}：保留本站增量 {len(local_only)} 个（{', '.join(local_only)}）")
        if not changed:
            continue
        record.setdefault("id", name)
        record.setdefault("entrypoint", "")
        record.setdefault("status", "published")
        record.setdefault("owner", "")
        record.setdefault("org_visibility", "public")
        record["files"] = dict(sorted(merged.items()))
        record["_meta"] = {
            "skill": name,
            "bytes": sum(len(v["text"].encode("utf-8")) for v in merged.values()),
            "files": len(merged),
            "skipped": sorted(p for p in (s.get("supporting_files") or {}) if p not in files),
        }
        if write:
            dump_package(record, dst)
        log.append(f"  {name}: " + ", ".join(f"{a}{p}" for a, p in changed))
    return log


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--snapshot", required=True, help="快照目录（含 skills.json / files.json）")
    ap.add_argument("--write", action="store_true", help="真正落盘；默认只报差异")
    ap.add_argument("--check", action="store_true", help="同默认行为，显式表达只读")
    ap.add_argument("--prune", action="store_true", help="删掉上游目录里没有的条目（默认保留本站自建）")
    args = ap.parse_args()

    skills = load_snapshot(args.snapshot)
    cache = load_file_cache(args.snapshot)
    print(f"上游官方技能 {len(skills)} 条，正文缓存 {len(cache)} 个文件")

    # 顺序要紧：先落正文（含保留本站增量），再按磁盘结果重建文件树。
    for title, log in (
        ("目录 skills-index.ts", sync_index(skills, args.write, args.prune)),
        ("包内正文 public/skill-files", sync_skill_files(skills, cache, args.write)),
        ("文件树 skill-packages-captured.ts", sync_packages(skills, args.write)),
    ):
        print(f"\n[{title}]")
        for line in log:
            print(line)
    if not args.write:
        print("\n（只读模式：没有写任何文件，加 --write 落盘）")


if __name__ == "__main__":
    sys.exit(main())
