#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""22 疾病体积模型：用 census 的 (rows, wire bytes) 回归，检验"恒定块"前提；给出理论最小体积。"""
import json, statistics

CEN = json.load(open("E:/biomni-dive-20261118/evidence/atlas-disease-census-20261118.json", encoding="utf-8"))
items = [x for x in CEN["items"] if x["status"] == 200]
MIN = lambda o: json.dumps(o, ensure_ascii=False, separators=(",", ":")).encode()
B = lambda o: len(MIN(o))

pl = json.load(open("E:/biomni-dive-20261118/data/_ad-payload.json", "rb"))
ad = [x for x in items if x["p"] == "ad"][0]

# --- 拟合（排除 AD，AD 有 441 条 annotations 与独特列集） ---
fit = [x for x in items if x["p"] != "ad"]
n = len(fit)
sx = sum(x["rows"] for x in fit); sy = sum(x["bytes"] for x in fit)
sxx = sum(x["rows"] ** 2 for x in fit); sxy = sum(x["rows"] * x["bytes"] for x in fit)
b = (n * sxy - sx * sy) / (n * sxx - sx * sx)
a = (sy - b * sx) / n
print(f"回归 wire = {a:,.0f} + {b:,.1f} × rows   (n={n}, 不含 AD)")
ss_tot = sum((x["bytes"] - sy / n) ** 2 for x in fit)
ss_res = sum((x["bytes"] - (a + b * x["rows"])) ** 2 for x in fit)
print(f"R² = {1 - ss_res / ss_tot:.5f}")
print(f"AD 预测 {a + b*147:,.0f} vs 实测 {ad['bytes']:,}  残差 {(a+b*147-ad['bytes'])/ad['bytes']*100:+.2f}%")
res = [(x["p"], (x["bytes"] - (a + b * x["rows"])) / x["bytes"] * 100) for x in fit]
print("\n逐疾病残差：")
for p, r in sorted(res, key=lambda t: t[1]):
    print(f"  {p:8s} {r:+6.2f}%")
print("残差绝对值中位数 %.2f%%  最大 %.2f%%" % (statistics.median(abs(r) for _, r in res), max(abs(r) for _, r in res)))

# --- 常数项对账：AD 的非 rows 实测值（dft 口径，与 census 同口径）---
DFT = lambda o: json.dumps(o, ensure_ascii=False).encode()
non_rows_ad = {k: len(DFT(v)) for k, v in pl.items() if k not in ("rows",)}
print("\nAD 非 rows 字段（dft 口径）合计 %d" % sum(non_rows_ad.values()))
print({k: v for k, v in sorted(non_rows_ad.items(), key=lambda t: -t[1])})
quotes = MIN(pl).count(b'"')
print("payload 双引号数量 =", quotes, "→ 线上转义膨胀 %.2f%%" % (quotes / len(MIN(pl)) * 100))

# --- 理论最小体积（原始口径） ---
# 恒定块：metrics + diseases + target_page_genes + scoring_policy + scored_metric_count
const_raw = B({k: pl[k] for k in ("metrics", "diseases", "target_page_genes", "scoring_policy", "scored_metric_count")})
print("\n恒定块(原始, minified) =", const_raw)

# 每疾病：wire 反推 rows（用 AD 的 rows 占位比反推）
# 先算 AD 的 rows 在 wire 中的份额
ad_rows_wire = B(pl["rows"])
print("AD rows(minified) =", ad_rows_wire, "占 payload %.1f%%" % (ad_rows_wire / B(pl) * 100))

total_wire = CEN["total_bytes"]
# 变化块 = rows + annotations + assets + disease doc（用 AD 的比例外推）
# 用回归斜率 b 作为"每行 wire 字节"（含行内全部内容与转义）
print(f"\n每行 wire ≈ {b:,.0f} B")
rows_wire_all = sum(x["rows"] for x in items) * b
const_wire_all = total_wire - rows_wire_all
print(f"22 疾病合计 wire = {total_wire:,}")
print(f"其中 rows 部分 ≈ {rows_wire_all:,.0f} ({rows_wire_all/total_wire*100:.1f}%)，非 rows ≈ {const_wire_all:,.0f} ({const_wire_all/total_wire*100:.1f}%)")
print(f"若非 rows 只存一份：理论最小 wire ≈ {rows_wire_all + const_wire_all/22:,.0f}  (省 {1 - (rows_wire_all + const_wire_all/22)/total_wire:.1%})")
