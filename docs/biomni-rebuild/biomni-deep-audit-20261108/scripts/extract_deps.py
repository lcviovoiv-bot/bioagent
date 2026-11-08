import os, re, glob, csv, json, collections

ROOT = r"E:\pa\audit\docs\biomni-rebuild\biomni-full-audit-20261107"
OUT = r"E:\ResDomain\biomni-audit-20261108\data"

id2name = {}
for name, v in json.load(open(os.path.join(OUT, "skill-name-to-page.json"), encoding="utf-8")).items():
    id2name[v["id"]] = name

PKGS = ["DESeq2", "edgeR", "limma", "Seurat", "scanpy", "AnnData", "pandas", "numpy", "scikit-learn",
        "RDKit", "OpenBabel", "Vina", "AlphaFold", "BLAST", "samtools", "bcftools", "STAR", "HISAT2",
        "Salmon", "kallisto", "MultiQC", "FastQC", "Trimmomatic", "GATK", "CellRanger", "scVI",
        "scGPT", "GEARS", "PyTorch", "transformers", "ChEMBL", "PubChem", "UniProt", "PDB", "GEO",
        "TCGA", "gnomAD", "ClinVar", "Ensembl", "KEGG", "Reactome", "STRING", "OpenTargets", "GTEx",
        "SuSiE", "FlowSOM", "CATALYST", "ImageJ", "CellProfiler", "AutoDock"]

rows = []
cnt = collections.Counter()
for p in glob.glob(os.path.join(ROOT, "app", "pages", "skills_skill_*__section_marketplace.txt")):
    t = open(p, encoding="utf-8", errors="replace").read()
    if len(t) < 1500 or "No markdown preview" in t:
        continue
    sid = os.path.basename(p).split("_")[2]
    name = id2name.get(sid)
    if not name:
        m = re.search(r"返回中心\s+([a-z][a-z0-9\-]{2,})", t)
        name = m.group(1) if m else sid
    key = "Main guidance loaded from the skill package."
    body = t.split(key, 1)[1] if key in t else t
    found = [k for k in PKGS if re.search(r"\b" + re.escape(k) + r"\b", body)]
    for k in found:
        cnt[k] += 1
    rows.append({
        "skill": name,
        "chars": len(body),
        "packages": ";".join(found),
        "scripts": len(set(re.findall(r"scripts/[\w\-./]+", body))),
        "references": len(set(re.findall(r"references/[\w\-./]+", body))),
    })

rows.sort(key=lambda r: -r["chars"])
with open(os.path.join(OUT, "skill-dependencies.csv"), "w", newline="", encoding="utf-8-sig") as f:
    w = csv.DictWriter(f, fieldnames=["skill", "chars", "packages", "scripts", "references"])
    w.writeheader(); w.writerows(rows)

print("skills", len(rows))
print("pkg top", cnt.most_common(15))
print("no pkg", sum(1 for r in rows if not r["packages"]))
print("top chars", [(r["skill"], r["chars"]) for r in rows[:5]])
