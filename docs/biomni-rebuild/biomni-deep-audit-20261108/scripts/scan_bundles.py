import re, glob, json, os

SRC = r"E:\pa\src"
OUT = r"E:\ResDomain\biomni-audit-20261108\data"
os.makedirs(OUT, exist_ok=True)

files = glob.glob(os.path.join(SRC, "**", "*.js"), recursive=True)
files += glob.glob(os.path.join(SRC, "**", "*.css"), recursive=True)

flags = {}
endpoints = set()
urls = set()
version_markers = set()

for f in files:
    t = open(f, encoding="utf-8", errors="replace").read()
    for m in re.finditer(r"NEXT_PUBLIC_[A-Z0-9_]+", t):
        name = m.group(0)
        ctx = t[max(0, m.start() - 80): m.end() + 120]
        flags.setdefault(name, set()).add(re.sub(r"\s+", " ", ctx)[:200])
    endpoints |= set(re.findall(r"[\"'`](/v1/[a-z0-9\-/{}_\.]+)[\"'`]", t))
    endpoints |= set(re.findall(r"[\"'`](/experimental/[a-z0-9\-/{}_\.]+)[\"'`]", t))
    urls |= set(re.findall(r"https?://[a-z0-9\.\-]*phylo\.bio[a-z0-9/\.\-_]*", t))
    version_markers |= set(re.findall(r"\"(v?\d+\.\d+\.\d+[a-z0-9\-]*)\"", t))

print("files:", len(files))
print("flags:", len(flags))
print("endpoints:", len(endpoints))
print("phylo urls:", len(urls))
print("sample urls:", sorted(urls)[:8])
print("sample endpoints:", sorted(endpoints)[:12])

with open(os.path.join(OUT, "bundle-flags.json"), "w", encoding="utf-8") as f:
    json.dump({k: sorted(v)[:2] for k, v in flags.items()}, f, ensure_ascii=False, indent=1)
with open(os.path.join(OUT, "bundle-endpoints.json"), "w", encoding="utf-8") as f:
    json.dump(sorted(endpoints), f, ensure_ascii=False, indent=1)
with open(os.path.join(OUT, "bundle-urls.json"), "w", encoding="utf-8") as f:
    json.dump(sorted(urls), f, ensure_ascii=False, indent=1)

# print one flag context sample
for k in list(flags)[:3]:
    print("\nFLAG", k, "=>", list(flags[k])[0][:180])
