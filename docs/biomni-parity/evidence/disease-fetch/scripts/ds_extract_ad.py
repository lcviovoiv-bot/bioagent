#!/usr/bin/env python3
"""从 AD 录制中抽出 payload 顶层，落盘为独立 JSON，供后续解剖。"""
import json, os, hashlib

SRC = "E:/tmp/atlas-app-query-data.json"
OUT = "E:/biomni-dive-20261118/data/_ad-payload.json"

d = json.loads(open(SRC, "rb").read())
item = d[0]
row0 = item["data"]["rows"][0]
print("columns", item["data"]["columns"], "row0 type", type(row0).__name__)
cell = list(row0.values())[0] if isinstance(row0, dict) else row0[0]
if isinstance(cell, str):
    payload = json.loads(cell)
else:
    payload = cell
os.makedirs(os.path.dirname(OUT), exist_ok=True)
raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
open(OUT, "wb").write(raw)
print("payload bytes(minified)", len(raw), "sha256", hashlib.sha256(raw).hexdigest())
print("keys", list(payload.keys()))
for k, v in payload.items():
    b = len(json.dumps(v, ensure_ascii=False, separators=(",", ":")).encode())
    n = len(v) if hasattr(v, "__len__") else ""
    print(f"  {k:26s} {type(v).__name__:8s} len={n:<6} bytes={b}")
