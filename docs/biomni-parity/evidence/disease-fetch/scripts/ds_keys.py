#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""逐键开销分析：metrics 内部、rows.profile 内部、metric_values 内部；并量化 S3 瘦身空间。"""
import json, collections

P = "E:/biomni-dive-20261118/data/_ad-payload.json"
pl = json.load(open(P, "rb"))
MIN = lambda o: json.dumps(o, ensure_ascii=False, separators=(",", ":")).encode()
B = lambda o: len(MIN(o))

# ---------- metrics 逐键 ----------
metrics = pl["metrics"]
mk = collections.Counter()
for m in metrics:
    for k, v in m.items():
        mk[k] += B(v) + len(k) + 4
print("== metrics 逐键（344 条合计）==")
tot = B(metrics)
for k, b in mk.most_common():
    print(f"  {k:32s} {b:8d}  {b/tot*100:5.1f}%  avg/条 {b/len(metrics):7.0f}")

# ---------- rows.profile 逐键 ----------
rows = pl["rows"]
pk = collections.Counter()
pn = collections.Counter()
for r in rows:
    for k, v in r["profile"].items():
        pk[k] += B(v) + len(k) + 4
        pn[k] += 1
ptot = sum(pk.values())
print(f"\n== rows.profile 逐键：{len(pk)} 个键，合计 {ptot} ==")
for k, b in pk.most_common(35):
    print(f"  {k:36s} {b:9d}  {b/ptot*100:5.1f}%  出现 {pn[k]}/{len(rows)}")

referenced = {m.get("profile_column") for m in metrics if m.get("profile_column")}
print("\nmetrics.profile_column 去重数:", len(referenced))
unref = {k: v for k, v in pk.items() if k not in referenced}
print(f"profile 中未被任何 metric 引用的键: {len(unref)} 个，合计 {sum(unref.values())} B ({sum(unref.values())/ptot*100:.1f}%)")
for k, b in sorted(unref.items(), key=lambda x: -x[1])[:30]:
    print(f"  {k:36s} {b:9d}")

# metric_values 的键是否全在 metrics 的 metric_name 里
mvk = collections.Counter()
for r in rows:
    for k, v in r["metric_values"].items():
        mvk[k] += B(v) + len(k) + 4
mvt = sum(mvk.values())
print(f"\n== rows.metric_values：{len(mvk)} 键，合计 {mvt} ==")
names = {m["metric_name"] for m in metrics}
print("metric_values 键全部属于 metrics.metric_name:", set(mvk) <= names, "| 差集:", list(set(mvk) - names)[:5])

# 同值核对：metric_values[name] 是否等于 profile[profile_column]
mism = 0
checked = 0
for r in rows:
    prof, mv = r["profile"], r["metric_values"]
    for m in metrics:
        col = m.get("profile_column")
        if not col or m["metric_name"] not in mv:
            continue
        checked += 1
        want = prof.get(col)
        if not isinstance(want, (int, float, str, bool)) or want is None:
            want = None
        got = mv[m["metric_name"]]
        if isinstance(want, float) or isinstance(got, float):
            if abs((want or 0) - (got or 0)) > 1e-12:
                mism += 1
        elif want != got:
            mism += 1
print(f"metric_values 可由 profile 重建的校验：checked={checked} mismatch={mism}")

# ---------- annotations / assets ----------
print("\nannotations 每条平均 %.0f B" % (B(pl["annotations"]) / max(1, len(pl["annotations"]))))
print("assets 每条平均 %.0f B" % (B(pl["representative_assets"]) / max(1, len(pl["representative_assets"]))))

# ---------- 瘦身候选方案的字段集 ----------
KEEP_PROFILE_EXTRA = ["id", "disease_id", "score", "total_score", "dashboard_score", "metric_annotations"]
