#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""终版：22 疾病逐条体积模型（现状口径 + T2 瘦身口径）、理论最小体积、优先级。
压缩字节一律由 AD 实测曲线插值（data/_scale-curve*.json），AD 作为校验点。
"""
import json, bisect

D = "E:/biomni-dive-20261118"
census = json.load(open(f"{D}/evidence/atlas-disease-census-20261118.json", encoding="utf-8"))
items = [x for x in census["items"] if x["status"] == 200]
full = json.load(open(f"{D}/data/_scale-curve.json"))
t2 = json.load(open(f"{D}/data/_scale-curve-t2.json"))
t2 = [c for c in t2 if c["n"] <= 147]
comp = {r["file"]: r for r in json.load(open(f"{D}/data/_compress.json"))}

def per_row(cur, n, key):
    """返回该行数下的每行字节数（线性插值）"""
    xs = [c["n"] for c in cur]; ys = [c[key] for c in cur]
    if n <= xs[0]:
        i = 0
        return ys[0] / xs[0] if n >= xs[0] * 0.95 else ys[0] / xs[0]
    if n >= xs[-1]:
        return ys[-1] / xs[-1]
    i = bisect.bisect_left(xs, n)
    x0, x1, y0, y1 = xs[i - 1], xs[i], ys[i - 1], ys[i]
    return (y0 + (y1 - y0) * (n - x0) / (x1 - x0)) / n

CONST_GZ = comp["metrics.json"]["gzip"] + comp["tpg.json"]["gzip"] + comp["diseases.json"]["gzip"]
CONST_BR = comp["metrics.json"]["brotli"] + comp["tpg.json"]["brotli"] + comp["diseases.json"]["brotli"]
CONST_RAW = comp["metrics.json"]["raw"] + comp["tpg.json"]["raw"] + comp["diseases.json"]["raw"]
ANN_GZ, ANN_BR, ANN_RAW = comp["annotations.json"]["gzip"], comp["annotations.json"]["brotli"], comp["annotations.json"]["raw"]
SMALL_GZ = comp["assets.json"]["gzip"] + comp["disease.json"]["gzip"] + comp["policy.json"]["gzip"]
SMALL_BR = comp["assets.json"]["brotli"] + comp["disease.json"]["brotli"] + comp["policy.json"]["brotli"]
SMALL_RAW = comp["assets.json"]["raw"] + comp["disease.json"]["raw"] + comp["policy.json"]["raw"]
T2_ROWS_RATIO = 3022677 / 6140878      # T2 rows 原始体积 / 现状 rows 原始体积
VOCAB_RAW, VOCAB_GZ, VOCAB_BR = 16666, 300, 200

out = []
for x in items:
    n, ann = x["rows"], (441 if x["p"] == "ad" else 0)
    gz = CONST_GZ + per_row(full, n, "gzip") * n + SMALL_GZ + (ANN_GZ if ann else 0)
    br = CONST_BR + per_row(full, n, "brotli") * n + SMALL_BR + (ANN_BR if ann else 0)
    gz2 = CONST_GZ + per_row(t2, n, "gzip") * n + SMALL_GZ + (ANN_GZ if ann else 0) + VOCAB_GZ
    br2 = CONST_BR + per_row(t2, n, "brotli") * n + SMALL_BR + (ANN_BR if ann else 0) + VOCAB_BR
    raw2 = CONST_RAW + per_row(full, n, "raw") * n * T2_ROWS_RATIO + (ANN_RAW if ann else 0) + SMALL_RAW + VOCAB_RAW
    out.append({
        "slug": x["p"], "rows": n, "bytes": x["bytes"], "content_bytes_est": round(x["bytes"] / 1.0596),
        "gzip_bytes": round(gz), "brotli_bytes": round(br),
        "trimmed_raw_est": round(raw2), "trimmed_gzip_est": round(gz2), "trimmed_brotli_est": round(br2),
        "required_bytes_after_trim": round(raw2),
        "annotations": ann, "assets": x["assets"], "upstream_ms": x["ms"],
        "bytes_per_row": round(x["bytes"] / n),
    })

ad = [r for r in out if r["slug"] == "ad"][0]
print("== AD 校验（估计 vs 实测）==")
for label, est, meas in [("gzip 现状", ad["gzip_bytes"], 1319289), ("brotli 现状", ad["brotli_bytes"], 214094),
                         ("gzip T2", ad["trimmed_gzip_est"], 310450), ("brotli T2", ad["trimmed_brotli_est"], 172111),
                         ("raw T2", ad["trimmed_raw_est"], 3891417)]:
    print(f"  {label:14s} {est:>10,} vs {meas:>10,}  {(est/meas-1)*100:+6.1f}%")

# 优先级：AD=0；其余按 rows 降序
rest = sorted([r for r in out if r["slug"] != "ad"], key=lambda r: -r["rows"])
for i, r in enumerate(rest, 1):
    r["priority"] = i
ad["priority"] = 0
out.sort(key=lambda r: r["priority"])

print("\n== 逐疾病 ==")
hdr = f"{'#':>2} {'slug':7s} {'rows':>4} {'wire MB':>8} {'gz KB':>7} {'br KB':>6} {'T2 raw MB':>9} {'T2 gz KB':>9} {'T2 br KB':>8} {'ms':>6}"
print(hdr)
for r in out:
    print(f"{r['priority']:>2} {r['slug']:7s} {r['rows']:>4} {r['bytes']/1e6:8.2f} {r['gzip_bytes']/1024:7.0f} "
          f"{r['brotli_bytes']/1024:6.0f} {r['trimmed_raw_est']/1e6:9.2f} {r['trimmed_gzip_est']/1024:9.0f} "
          f"{r['trimmed_brotli_est']/1024:8.0f} {str(r['upstream_ms'] or '-'):>6}")

agg = lambda k: sum(r[k] for r in out)
tot_wire, tot_rows = agg("bytes"), agg("rows")
N = len(out)
res = {
    "totals": {
        "wire_bytes": tot_wire, "rows": tot_rows,
        "gzip_22": agg("gzip_bytes"), "brotli_22": agg("brotli_bytes"),
        "trimmed_raw_22": agg("trimmed_raw_est"), "trimmed_gzip_22": agg("trimmed_gzip_est"), "trimmed_brotli_22": agg("trimmed_brotli_est"),
        "min_raw_no_trim": agg("bytes") - (N - 1) * CONST_RAW,
        "min_gzip_no_trim": agg("gzip_bytes") - (N - 1) * CONST_GZ,
        "min_brotli_no_trim": agg("brotli_bytes") - (N - 1) * CONST_BR,
        "min_raw_trimmed": agg("trimmed_raw_est") - (N - 1) * CONST_RAW,
        "min_gzip_trimmed": agg("trimmed_gzip_est") - (N - 1) * CONST_GZ,
        "min_brotli_trimmed": agg("trimmed_brotli_est") - (N - 1) * CONST_BR,
        "const_raw": CONST_RAW, "const_gzip": CONST_GZ, "const_brotli": CONST_BR,
    },
    "diseases": out,
    "current_snapshot": {
        "file": "public/bioagent-apps/atlas/app-query-data.json",
        "bytes": 12016643, "gzip": 1850305, "brotli": 478361,
        "records": 3,
        "sql_bytes": 42501, "response_bytes": 11974090,
        "split": {"ad_dashboard": 7735661, "psen1_detail": 2485773, "app_detail": 1752656},
        "first_screen_parse_ms_desktop": 68.7,
        "note": "首屏在第一条 app.query 时无条件下载并解析整份文件；35.4% 是两条未打开的详情页",
    },
    "measured_ad": {
        "payload_minified": 6992931, "wire_body": 7735661,
        "gzip_full": 1319289, "brotli_full": 214094,
        "t1_raw": 5316622, "t1_gzip": 514625, "t1_brotli": 177572,
        "t2_raw": 3891417, "t2_gzip": 310450, "t2_brotli": 172111,
        "json_parse_ms_desktop": 19.6,
        "note": "其余 21 个疾病无 body，只有 census 的 (rows, wire bytes)；压缩字节按 AD 曲线外推",
    },
}
print("\n== 汇总 ==")
for k, v in res["totals"].items():
    if v is None: continue
    print(f"  {k:22s} {v:>13,}  ({v/2**20:6.2f} MiB)")

json.dump({"generated_at": "2026-11-18", "note": "bytes 为 census 实测 wire 字节；压缩字节为 AD 实测曲线外推，AD 校验误差 ≤3.4%",
           **res}, open(f"{D}/data/disease-strategy-20261118.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("\nwrote", f"{D}/data/disease-strategy-20261118.json")
