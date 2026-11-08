import os, re, glob, csv, json

ROOT = r"E:\pa\audit\docs\biomni-rebuild\biomni-full-audit-20261107"
SRC = r"E:\pa\biomni-src"
OUT = r"E:\ResDomain\biomni-audit-20261108\data"
os.makedirs(OUT, exist_ok=True)

# ---------- A. skill prompts ----------
rows = []
for p in glob.glob(os.path.join(ROOT, "app", "pages", "skills_skill_*__section_marketplace.txt")):
    t = open(p, encoding="utf-8", errors="replace").read()
    m = re.search(r"返回中心\s+([a-z][a-z0-9\-]{2,})", t)
    name = m.group(1) if m else ""
    stub = len(t) < 1500 or "No markdown preview" in t
    rows.append({
        "skill_id": os.path.basename(p).split("_")[2],
        "name": name,
        "chars": len(t),
        "stub": "yes" if stub else "",
        "scripts_refs": len(re.findall(r"scripts/[\w\-./]+", t)),
        "references_refs": len(re.findall(r"references/[\w\-./]+", t)),
        "when_to_use": "yes" if "When to Use" in t else "",
        "dont_use": "yes" if re.search(r"Don't use|Do not use|Not for", t) else "",
        "quick_start": "yes" if "Quick Start" in t else "",
        "workflow": "yes" if re.search(r"Workflow|Steps|Procedure", t) else "",
        "deliverable": "yes" if re.search(r"Deliverable|Outputs?|What you get", t) else "",
    })
with open(os.path.join(OUT, "skill-prompt-structure.csv"), "w", newline="", encoding="utf-8-sig") as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
    w.writeheader(); w.writerows(rows)
full = [r for r in rows if not r["stub"]]
print("skill pages", len(rows), "full", len(full))
print("with scripts", sum(1 for r in full if r["scripts_refs"] > 0),
      "with references", sum(1 for r in full if r["references_refs"] > 0),
      "when_to_use", sum(1 for r in full if r["when_to_use"]),
      "dont_use", sum(1 for r in full if r["dont_use"]))
print("median chars full", sorted(r["chars"] for r in full)[len(full)//2])

# ---------- B. docs facts ----------
pat = {
    "rate": re.compile(r"(requests? per minute|rpm|rate limit|At most \d+ tasks)", re.I),
    "price": re.compile(r"\$\s?\d"),
    "limit": re.compile(r"(at most|maximum|up to|limit|concurrent|timeout|expire)", re.I),
    "size": re.compile(r"(\d+\s?(GB|MB|KB|bytes))", re.I),
    "model": re.compile(r"\b(Standard|Fast|Max|Custom)\b"),
}
docs = []
for p in glob.glob(os.path.join(ROOT, "pages", "**", "*.md"), recursive=True):
    t = open(p, encoding="utf-8", errors="replace").read()
    rel = os.path.relpath(p, os.path.join(ROOT, "pages"))
    h1 = re.search(r"(?m)^#\s+(.+)$", t)
    h2 = re.findall(r"(?m)^##\s+(.+)$", t)
    facts = []
    for line in t.splitlines():
        s = line.strip()
        for k, rx in pat.items():
            if rx.search(s):
                facts.append({"kind": k, "text": re.sub(r"\s+", " ", s)[:240]})
                break
    docs.append({
        "path": rel,
        "title": h1.group(1).strip() if h1 else "",
        "h2": len(h2),
        "table_rows": sum(1 for l in t.splitlines() if l.strip().startswith("|")),
        "code_fences": t.count("```"),
        "facts": facts,
    })
with open(os.path.join(OUT, "docs-facts.json"), "w", encoding="utf-8") as f:
    json.dump(docs, f, ensure_ascii=False, indent=1)
print("docs", len(docs), "with facts", sum(1 for d in docs if d["facts"]))

# ---------- C. source map ----------
src_rows = []
for p in glob.glob(os.path.join(SRC, "**", "*.py"), recursive=True):
    t = open(p, encoding="utf-8", errors="replace").read()
    rel = os.path.relpath(p, SRC)
    src_rows.append({
        "path": rel,
        "lines": t.count("\n") + 1,
        "classes": len(re.findall(r"(?m)^class\s+\w+", t)),
        "defs": len(re.findall(r"(?m)^\s*def\s+\w+", t)),
        "imports": ",".join(sorted(set(re.findall(r"(?m)^(?:from|import)\s+([\w\.]+)", t)))[:6]),
    })
with open(os.path.join(OUT, "source-map.csv"), "w", newline="", encoding="utf-8-sig") as f:
    w = csv.DictWriter(f, fieldnames=list(src_rows[0].keys()))
    w.writeheader(); w.writerows(src_rows)
print("py files", len(src_rows), "total lines", sum(r["lines"] for r in src_rows),
      "classes", sum(r["classes"] for r in src_rows), "defs", sum(r["defs"] for r in src_rows))
print("top dirs:", sorted({r["path"].split(os.sep)[1] if os.sep in r["path"] else "." for r in src_rows}))
