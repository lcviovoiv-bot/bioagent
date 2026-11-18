#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""用 bundle 源码字符串扫描判定 profile 键是否被引用；量化"删除 bundle 从未引用的列"能省多少。"""
import json, collections, re

BUNDLE = "E:/tmp/r4git/public/bioagent-apps/atlas/index-ClxJF_0i.js"
js = open(BUNDLE, encoding="utf-8", errors="replace").read()
pl = json.load(open("E:/biomni-dive-20261118/data/_ad-payload.json", "rb"))
MIN = lambda o: json.dumps(o, ensure_ascii=False, separators=(",", ":")).encode()
B = lambda o: len(MIN(o))

rows = pl["rows"]
pk = collections.Counter()
for r in rows:
    for k, v in r["profile"].items():
        pk[k] += B(v) + len(k) + 4

used, unused = {}, {}
for k in pk:
    n = js.count(k) + js.count('"' + k + '"')
    (used if n else unused)[k] = n
tot = sum(pk.values())
un_bytes = sum(pk[k] for k in unused)
print(f"profile 键 {len(pk)} 个；bundle 中未出现 {len(unused)} 个，占 {un_bytes} B ({un_bytes/tot*100:.1f}%)")
print("未引用键（按字节降序）:")
for k in sorted(unused, key=lambda x: -pk[x])[:40]:
    print(f"  {k:44s} {pk[k]:8d}")
print("\n被引用但只出现 1 次的键（启发式，可能有误伤）:")
one = sorted([k for k, n in used.items() if n == 1], key=lambda x: -pk[x])
print(len(one), "个，合计", sum(pk[k] for k in one), "B")
print(one[:20])

# metric_annotations 的键（profile_column）是否都被 metrics 引用
ref = {m.get("profile_column") for m in pl["metrics"] if m.get("profile_column")}
mak = set()
for r in rows:
    mak |= set(r["profile"]["metric_annotations"])
print("\nmetric_annotations 键数", len(mak), "不在 metrics.profile_column 中的:", len(mak - ref))

# 各疾病 rows 数与 profile 大小的关系：先给 AD 的每行 profile 平均
print("\nAD 每行 profile 平均", sum(B(r["profile"]) for r in rows) / len(rows))
