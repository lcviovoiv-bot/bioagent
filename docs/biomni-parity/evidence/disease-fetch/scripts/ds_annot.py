#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""拆解 rows.profile.metric_annotations：结构、重复度、可回填性；并输出组件切片供压缩测量。"""
import json, collections, os

P = "E:/biomni-dive-20261118/data/_ad-payload.json"
OUT = "E:/biomni-dive-20261118/data/_split"
os.makedirs(OUT, exist_ok=True)
pl = json.load(open(P, "rb"))
MIN = lambda o: json.dumps(o, ensure_ascii=False, separators=(",", ":")).encode()
B = lambda o: len(MIN(o))
rows = pl["rows"]
metrics = pl["metrics"]
mby = {m["metric_name"]: m for m in metrics}

# 1. 结构
ma0 = rows[0]["profile"]["metric_annotations"]
print("metric_annotations 条目数(row0):", len(ma0), "bytes:", B(ma0))
kinds = collections.Counter()
for r in rows:
    for k, v in r["profile"]["metric_annotations"].items():
        kinds[tuple(sorted(v.keys()))] += 1
print("内部键组合分布:", kinds.most_common())
print("样本:", MIN(list(ma0.items())[:3]).decode()[:600])

# 2. 逐子键字节
sub = collections.Counter()
for r in rows:
    for k, v in r["profile"]["metric_annotations"].items():
        for kk, vv in v.items():
            sub[kk] += B(vv) + len(kk) + 4
tot = sum(sub.values())
print("\nmetric_annotations 子键字节:")
for k, b in sub.most_common():
    print(f"  {k:32s} {b:9d} {b/tot*100:5.1f}%")

# 3. 去重度：不同取值的数量
distinct = collections.defaultdict(set)
for r in rows:
    for k, v in r["profile"]["metric_annotations"].items():
        for kk, vv in v.items():
            distinct[kk].add(json.dumps(vv, ensure_ascii=False, sort_keys=True))
print("\n不同取值个数:", {k: len(v) for k, v in distinct.items()})

# 4. 能否由 metrics 回填 explanation
mism = same = 0
for r in rows:
    for k, v in r["profile"]["metric_annotations"].items():
        if "missing_data_explanation" in v and k in mby:
            if v["missing_data_explanation"] == mby[k].get("missing_data_explanation"):
                same += 1
            else:
                mism += 1
print(f"missing_data_explanation 与 metrics 同文校验: same={same} diff={mism}")

# 5. 每行 metric_annotations 字节分布
sizes = [B(r["profile"]["metric_annotations"]) for r in rows]
print(f"metric_annotations/row: mean={sum(sizes)/len(sizes):.0f} min={min(sizes)} max={max(sizes)}")

# 6. 切片落盘
def dump(name, obj):
    open(os.path.join(OUT, name + ".json"), "wb").write(MIN(obj))

dump("metrics", pl["metrics"])
dump("annotations", pl["annotations"])
dump("assets", pl["representative_assets"])
dump("tpg", pl["target_page_genes"])
dump("diseases", pl["diseases"])
dump("disease", pl["disease"])
dump("policy", pl["scoring_policy"])
dump("rows_target", [r["target"] for r in rows])
dump("rows_states", [r["metric_states"] for r in rows])
dump("rows_mv", [r["metric_values"] for r in rows])
dump("rows_profile_no_ma", [{k: v for k, v in r["profile"].items() if k != "metric_annotations"} for r in rows])
dump("rows_ma", [r["profile"]["metric_annotations"] for r in rows])
dump("rows_full", [{"profile": r["profile"], "target": r["target"], "metric_states": r["metric_states"], "metric_values": r["metric_values"]} for r in rows])

# 7. 纯 dashboard 视图：只留 metrics 展示字段 + metric_values（可选重建）
print("\n已写出切片:", sorted(os.listdir(OUT)))
