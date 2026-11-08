import os, re, glob, csv, json, collections

ROOT = r"E:\pa\audit\docs\biomni-rebuild\biomni-full-audit-20261107"
SRC = r"E:\pa\biomni-src"
OUT = r"E:\ResDomain\biomni-audit-20261108\data"
os.makedirs(OUT, exist_ok=True)

# ---------- A. app IA ----------
app_rows = []
labels = collections.Counter()
empty = collections.Counter()
for p in glob.glob(os.path.join(ROOT, "app", "pages", "*.txt")):
    t = open(p, encoding="utf-8", errors="replace").read()
    fn = os.path.basename(p)[:-4]
    route = fn.replace("__", "/").replace("_", "/")
    for lab in ["Target Atlas (beta)", "MJFF T2T Parkinson's Atlas", "Data Analysis Complete Pipeline",
                "Sarek Variant Calling", "WES Variant Calling", "REA private pkg dump", "云盘",
                "Published results", "User uploads", "Quick Tasks", "SAMPLE", "BIOMNI APPS"]:
        if lab in t:
            labels[lab] += 1
    for e in ["No published results yet", "No results", "暂无", "Nothing here", "empty"]:
        if e in t:
            empty[e] += 1
    app_rows.append({"page": fn, "route": route, "chars": len(t)})
with open(os.path.join(OUT, "app-ia.csv"), "w", newline="", encoding="utf-8-sig") as f:
    w = csv.DictWriter(f, fieldnames=["page", "route", "chars"]); w.writeheader(); w.writerows(app_rows)
print("app pages", len(app_rows), "labels", labels.most_common(6), "empty", empty.most_common(4))

# ---------- B. skill dependencies ----------
PKGS = ["DESeq2", "edgeR", "limma", "Seurat", "scanpy", "AnnData", "pandas", "numpy", "scikit-learn",
        "RDKit", "OpenBabel", "Vina", "AlphaFold", "BLAST", "samtools", "bcftools", "STAR", "HISAT2",
        "Salmon", "kallisto", "MultiQC", "FastQC", "Trimmomatic", "GATK", "CellRanger", "scVI",
        "scGPT", "GEARS", "PyTorch", "transformers", "ChEMBL", "PubChem", "UniProt", "PDB", "GEO",
        "TCGA", "gnomAD", "ClinVar", "Ensembl", "KEGG", "Reactome", "STRING", "OpenTargets", "GTEx",
        "SuSiE", "FlowSOM", "CATALYST", "ImageJ", "Fiji", "CellProfiler", "AutoDock"]
pkg_count = collections.Counter()
dep_rows = []
for p in glob.glob(os.path.join(ROOT, "app", "pages", "skills_skill_*__section_marketplace.txt")):
    t = open(p, encoding="utf-8", errors="replace").read()
    if len(t) < 1500 or "No markdown preview" in t:
        continue
    m = re.search(r"返回中心\s+([a-z][a-z0-9\-]{2,})", t)
    name = m.group(1) if m else os.path.basename(p)
    scripts = sorted(set(re.findall(r"scripts/[\w\-./]+", t)))
    refs = sorted(set(re.findall(r"references/[\w\-./]+", t)))
    found = [k for k in PKGS if re.search(r"\b" + re.escape(k) + r"\b", t)]
    for k in found:
        pkg_count[k] += 1
    dep_rows.append({
        "skill": name,
        "chars": len(t),
        "scripts": len(scripts),
        "references": len(refs),
        "packages": ";".join(found),
        "scripts_sample": ";".join(scripts[:4]),
        "refs_sample": ";".join(refs[:4]),
    })
with open(os.path.join(OUT, "skill-dependencies.csv"), "w", newline="", encoding="utf-8-sig") as f:
    w = csv.DictWriter(f, fieldnames=list(dep_rows[0].keys())); w.writeheader(); w.writerows(dep_rows)
print("dep rows", len(dep_rows), "top pkgs", pkg_count.most_common(12))

# ---------- C. source functions ----------
fn_rows = []
for p in glob.glob(os.path.join(SRC, "**", "*.py"), recursive=True):
    rel = os.path.relpath(p, SRC)
    cur = ""
    for line in open(p, encoding="utf-8", errors="replace"):
        cm = re.match(r"^class\s+(\w+)", line)
        if cm:
            cur = cm.group(1)
        fm = re.match(r"^\s*def\s+(\w+)", line)
        if fm:
            fn_rows.append({"module": rel.replace("\\", "/"), "class": cur, "func": fm.group(1)})
with open(os.path.join(OUT, "source-functions.csv"), "w", newline="", encoding="utf-8-sig") as f:
    w = csv.DictWriter(f, fieldnames=["module", "class", "func"]); w.writeheader(); w.writerows(fn_rows)
mods = collections.Counter(r["module"] for r in fn_rows)
print("functions", len(fn_rows), "modules with defs", len(mods), "top", mods.most_common(5))
