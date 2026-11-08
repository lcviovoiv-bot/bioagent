import csv, re, os

ROOT = r"E:\pa\audit\docs\biomni-rebuild\biomni-full-audit-20261107"
OUT = r"E:\ResDomain\biomni-audit-20261108\data"
os.makedirs(OUT, exist_ok=True)

text = open(os.path.join(ROOT, "app", "pages", "skills.txt"), encoding="utf-8", errors="replace").read()
parts = re.split(r"Biomni Lab\s+(Enabled|Disabled)", text)

rows = []

# 第一条出现在分页前言里（... on clinical-trial-design-simulation EXPERIMENTAL DESIGN Use to ...）
first = re.search(
    r"(clinical-trial-design-simulation)\s+([A-Z][A-Z0-9 &/\-]{2,})\s+(.*?)\s+Last updated",
    parts[0],
    re.S,
)
if first:
    rows.append({
        "name": first.group(1),
        "cat": first.group(2),
        "beta": "no",
        "desc": re.sub(r"\s+", " ", first.group(3)).strip(),
        "state": "Enabled",
    })

for i in range(1, len(parts) - 1, 2):
    state, chunk = parts[i], parts[i + 1]
    m = re.match(
        r"\s*(?P<name>[a-z][a-z0-9\-]{2,})\s+"
        r"(?P<cat>[A-Z][A-Z0-9 &/\-]{2,})\s+"
        r"(?P<beta>Beta\s+)?"
        r"(?P<desc>.*?)\s+Last updated",
        chunk,
        re.S,
    )
    if not m:
        print("UNPARSED:", repr(chunk[:100]))
        continue
    d = m.groupdict()
    d["desc"] = re.sub(r"\s+", " ", d["desc"]).strip()
    d["state"] = state
    d["beta"] = "yes" if d.get("beta") else ""
    d.pop("beta", None) if False else None
    rows.append({
        "name": d["name"],
        "cat": d["cat"],
        "beta": "yes" if m.group("beta") else "no",
        "desc": d["desc"],
        "state": state,
    })

print("parsed:", len(rows), "beta:", sum(1 for r in rows if r["beta"] == "yes"))
with open(os.path.join(OUT, "skills.csv"), "w", newline="", encoding="utf-8-sig") as f:
    w = csv.DictWriter(f, fieldnames=["name", "cat", "beta", "desc", "state"])
    w.writeheader()
    w.writerows(rows)

cats = {}
for r in rows:
    cats[r["cat"]] = cats.get(r["cat"], 0) + 1
print("categories:", len(cats))
for k, v in sorted(cats.items(), key=lambda x: -x[1]):
    print(f"  {v:3d}  {k}")
print("total desc chars:", sum(len(r['desc']) for r in rows))
