#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""修正版瘦身阶梯（撤销"删除未引用列"这一不成立的假设）。
判定标准：一个 profile 键可删，必须同时满足
  (a) 不被任何 metric.profile_column 引用；
  (b) 在 bundle 源码里没有任何字面量出现。
实测：满足 (a)∪(b) 补集的键为 0 → 列级裁剪不可行。
因此只保留两种无损（可回填）变换：
  T1 删除 rows.metric_values（可由 metrics+profile 精确重建，已验证 0 mismatch）
  T2 在 T1 之上把 metric_annotations 的重复字符串提到词表（4/37/43/3 个取值）
"""
import json, os, collections

SRC = "E:/biomni-dive-20261118/data/_ad-payload.json"
OUT = "E:/biomni-dive-20261118/data/_variants2"
os.makedirs(OUT, exist_ok=True)
MIN = lambda o: json.dumps(o, ensure_ascii=False, separators=(",", ":")).encode()
B = lambda o: len(MIN(o))

pl = json.load(open(SRC, "rb"))

t1 = json.loads(json.dumps(pl))
for r in t1["rows"]:
    r.pop("metric_values", None)
open(f"{OUT}/t1_nomv.json", "wb").write(MIN(t1))

t2 = json.loads(json.dumps(t1))
vocab = {"availability": [], "missing_data_explanation": [], "missing_data_note": [], "value_note": []}
idx = {k: {} for k in vocab}
for r in t2["rows"]:
    ma = r["profile"].get("metric_annotations", {})
    compact = {}
    for col, ann in ma.items():
        arr = []
        for k in ("availability", "missing_data_explanation", "missing_data_note", "value_note"):
            if k in ann:
                key = json.dumps(ann[k], ensure_ascii=False, sort_keys=True)
                if key not in idx[k]:
                    idx[k][key] = len(vocab[k]); vocab[k].append(ann[k])
                arr.append(idx[k][key])
            else:
                arr.append(-1)
        while arr and arr[-1] == -1:
            arr.pop()
        compact[col] = arr
    r["profile"]["metric_annotations"] = compact
t2["_annotation_vocab"] = vocab
open(f"{OUT}/t2_dict.json", "wb").write(MIN(t2))

# T3：再把 metrics 里的长文案挪出主包（按需第二请求）——留给 S3 变体参考，不默认启用
t3 = json.loads(json.dumps(t2))
prose = []
for m in t3["metrics"]:
    prose.append({k: m.pop(k) for k in ("description", "source_provenance", "scoring_rationale") if k in m})
t3["_metric_prose"] = prose
open(f"{OUT}/t3_prose_split.json", "wb").write(MIN(t3))
open(f"{OUT}/t3_metric_prose_only.json", "wb").write(MIN(prose))

for f in sorted(os.listdir(OUT)):
    print(f"{f:26s} {os.path.getsize(os.path.join(OUT, f)):9d}")
print("T1 省", B(pl) - B(t1), "T2 省", B(pl) - B(t2), "T3 省", B(pl) - B(t3))
print("词表", {k: len(v) for k, v in vocab.items()}, B(vocab))
