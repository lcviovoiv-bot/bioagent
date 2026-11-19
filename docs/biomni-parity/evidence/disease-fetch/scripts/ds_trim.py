#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""构造 S3 瘦身阶梯 V0..V4，落盘为独立 JSON，供压缩与解析实测。
所有变换都是可逆的（bridge/服务端可原样回填成上游形状），因此不改 bundle。
"""
import json, collections, os

SRC = "E:/biomni-dive-20261118/data/_ad-payload.json"
BUNDLE = "E:/tmp/r4git/public/bioagent-apps/atlas/index-ClxJF_0i.js"
OUT = "E:/biomni-dive-20261118/data/_variants"
os.makedirs(OUT, exist_ok=True)
MIN = lambda o: json.dumps(o, ensure_ascii=False, separators=(",", ":")).encode()
B = lambda o: len(MIN(o))

pl = json.load(open(SRC, "rb"))
js = open(BUNDLE, encoding="utf-8", errors="replace").read()
rows = pl["rows"]

dead = set()
for k in rows[0]["profile"]:
    if js.count(k) == 0:
        dead.add(k)
print("死列:", len(dead))

# ---------- V1: 去掉 metric_values ----------
v1 = json.loads(json.dumps(pl))
for r in v1["rows"]:
    r.pop("metric_values", None)
open(f"{OUT}/v1_nomv.json", "wb").write(MIN(v1))

# ---------- V2: V1 + 去掉 bundle 未引用的 profile 死列 ----------
v2 = json.loads(json.dumps(v1))
for r in v2["rows"]:
    prof = r["profile"]
    for k in list(prof):
        if k in dead:
            del prof[k]
open(f"{OUT}/v2_deadcols.json", "wb").write(MIN(v2))

# ---------- V3: V2 + metric_annotations 字典化 ----------
v3 = json.loads(json.dumps(v2))
vocab = {"availability": [], "missing_data_explanation": [], "missing_data_note": [], "value_note": []}
idx = {k: {} for k in vocab}
rows_compact = []
for r in v3["rows"]:
    ma = r["profile"].get("metric_annotations", {})
    compact = {}
    for col, ann in ma.items():
        arr = []
        for k in ("availability", "missing_data_explanation", "missing_data_note", "value_note"):
            if k in ann:
                v = ann[k]
                key = json.dumps(v, ensure_ascii=False, sort_keys=True)
                if key not in idx[k]:
                    idx[k][key] = len(vocab[k])
                    vocab[k].append(v)
                arr.append(idx[k][key])
            else:
                arr.append(-1)
        while arr and arr[-1] == -1:
            arr.pop()
        compact[col] = arr
    r["profile"]["metric_annotations"] = compact
v3["_annotation_vocab"] = vocab
open(f"{OUT}/v3_dict.json", "wb").write(MIN(v3))

# ---------- V4: V3 + metrics 文案字段裁剪（保留展示必需的最小集） ----------
DROP_METRIC = ["description", "source_provenance", "scoring_rationale", "definition_version", "source_release", "source_as_of"]
v4 = json.loads(json.dumps(v3))
for m in v4["metrics"]:
    for k in DROP_METRIC:
        m.pop(k, None)
open(f"{OUT}/v4_metrics_lean.json", "wb").write(MIN(v4))

# ---------- 旁路：常量块（跨疾病共享） ----------
const = {k: v for k, v in pl.items() if k in ("metrics", "diseases", "target_page_genes", "scoring_policy", "scored_metric_count")}
open(f"{OUT}/c_const.json", "wb").write(MIN(const))
per_disease = {k: v for k, v in pl.items() if k in ("disease", "rows", "annotations", "representative_assets")}
open(f"{OUT}/c_disease.json", "wb").write(MIN(per_disease))

print("\n各版本字节：")
for f in sorted(os.listdir(OUT)):
    p = os.path.join(OUT, f)
    print(f"  {f:24s} {os.path.getsize(p):9d}")
print("\nV0 =", B(pl))
print("V1 省", B(pl) - B(v1))
print("V2 省", B(pl) - B(v2))
print("V3 省", B(pl) - B(v3))
print("V4 省", B(pl) - B(v4))
print("V3 词表大小：", {k: len(v) for k, v in vocab.items()}, "词表字节", B(vocab))
print("常量块", os.path.getsize(f"{OUT}/c_const.json"), "单疾病块", os.path.getsize(f"{OUT}/c_disease.json"))
