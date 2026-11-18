#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""AD payload 体积解剖：逐字段字节、rows 内部键分布、样本；并把每个字段落盘供压缩测量。"""
import json, os, collections

AD = "E:/biomni-dive-20261118/data/_ad-payload.json"
OUTDIR = "E:/biomni-dive-20261118/data/_fields"
os.makedirs(OUTDIR, exist_ok=True)

payload = json.load(open(AD, "rb"))
MIN = lambda o: json.dumps(o, ensure_ascii=False, separators=(",", ":")).encode()
DFT = lambda o: json.dumps(o, ensure_ascii=False).encode()

total_min = len(MIN(payload))
total_dft = len(DFT(payload))
print(f"payload minified={total_min}  default-sep={total_dft}  ratio={total_dft/total_min:.4f}")

print("\n== 顶层字段 ==")
print(f"{'key':26s} {'type':6s} {'len':>6s} {'min_bytes':>10s} {'dft_bytes':>10s} {'share':>7s}")
rows_out = []
for k, v in payload.items():
    bmin, bdft = len(MIN(v)), len(DFT(v))
    n = len(v) if hasattr(v, "__len__") else 0
    rows_out.append((k, type(v).__name__, n, bmin, bdft, bmin / total_min))
    print(f"{k:26s} {type(v).__name__:6s} {n:6d} {bmin:10d} {bdft:10d} {bmin/total_min*100:6.2f}%")

# ---- rows 内部结构 ----
rows = payload["rows"]
print("\n== rows[0] 顶层键 ==")
r0 = rows[0]
print("type", type(r0).__name__, "keys", list(r0.keys()) if isinstance(r0, dict) else None)
key_bytes = collections.Counter()
key_count = collections.Counter()
row_bytes = []
for r in rows:
    row_bytes.append(len(MIN(r)))
    for k, v in r.items():
        key_bytes[k] += len(MIN(v))
        key_count[k] += 1
rb = sum(row_bytes)
print(f"\nrows total={rb}  rows={len(rows)}  mean/row={rb/len(rows):.0f}  min={min(row_bytes)}  max={max(row_bytes)}")
print(f"{'row_key':34s} {'bytes':>10s} {'share':>7s} {'present':>8s} {'mean/row':>9s}")
for k, b in key_bytes.most_common():
    print(f"{k:34s} {b:10d} {b/rb*100:6.2f}% {key_count[k]:8d} {b/key_count[k]:9.0f}")

# 嵌套：找 rows 内最大的子结构
print("\n== rows[0] 逐键样本 ==")
for k, v in r0.items():
    s = json.dumps(v, ensure_ascii=False, separators=(",", ":"))
    print(f"  {k:28s} {type(v).__name__:7s} n={len(v) if hasattr(v,'__len__') else '':<5} bytes={len(s):<8} {s[:160]}")

# ---- target_page_genes ----
tpg = payload["target_page_genes"]
print("\n== target_page_genes ==")
print("len", len(tpg), "avg bytes/entry", len(MIN(tpg)) / len(tpg))
print("first 5:", MIN(tpg[:5]).decode())
print("last 3:", MIN(tpg[-3:]).decode())
print("types:", collections.Counter(type(x).__name__ for x in tpg))
if isinstance(tpg[0], dict):
    print("entry keys:", list(tpg[0].keys()))

# ---- metrics ----
m = payload["metrics"]
print("\n== metrics ==")
print("len", len(m), "bytes", len(MIN(m)), "avg", len(MIN(m)) / len(m))
print("keys union:", sorted({k for x in m for k in x}))
print("sample:", MIN(m[0]).decode()[:900])

# ---- annotations ----
an = payload["annotations"]
print("\n== annotations ==")
print("len", len(an), "bytes", len(MIN(an)))
if an:
    print("keys:", list(an[0].keys()))
    print("sample:", MIN(an[0]).decode()[:500])
    print("bytes/entry", len(MIN(an)) / len(an))

# ---- assets ----
ra = payload["representative_assets"]
print("\n== representative_assets ==")
print("len", len(ra), "bytes", len(MIN(ra)))
if ra:
    print("keys:", list(ra[0].keys()))
    print("sample:", MIN(ra[0]).decode()[:600])

# ---- diseases / disease / scoring_policy ----
for k in ("diseases", "disease", "scoring_policy"):
    v = payload[k]
    print(f"\n== {k} ==")
    if isinstance(v, list):
        print("len", len(v), "keys:", list(v[0].keys()))
        print("sample:", MIN(v[0]).decode()[:300])
        print("all slugs:", [x.get("code") or x.get("slug") for x in v][:25])
    else:
        print("keys:", list(v.keys()))
        print("sample:", MIN(v).decode()[:400])

# 落盘每个字段，供 Node 压缩
for k, v in payload.items():
    open(os.path.join(OUTDIR, f"{k}.json"), "wb").write(MIN(v))
open(os.path.join(OUTDIR, "_payload.min.json"), "wb").write(MIN(payload))
# rows 分块：恒定块 vs 变化块
const = {k: v for k, v in payload.items() if k not in ("rows", "annotations", "representative_assets", "disease", "diseases", "scoring_policy", "scored_metric_count")}
open(os.path.join(OUTDIR, "_const_core.json"), "wb").write(MIN(const))
print("\nwrote field files to", OUTDIR)
