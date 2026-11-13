"""极简 CDP 求值器：连到本地回环调试端口，在指定 page target 上执行 JS。

用法：
  python scripts/cdp_eval.py --expr "document.title"
  python scripts/cdp_eval.py --match skills --expr "location.href"
  python scripts/cdp_eval.py --expr-file probe.js

依赖 websocket-client。若未安装到全局，用 PYTHONPATH 指到本地目录：
  PYTHONPATH=D:/Bioserver/_deepdive/pylibs python scripts/cdp_eval.py ...
"""
import argparse
import json
import sys
import urllib.request

import websocket

PORT = 9333


def targets():
    with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json/list", timeout=5) as r:
        return json.load(r)


def pick(match):
    pages = [t for t in targets() if t.get("type") == "page"]
    if not pages:
        raise SystemExit("没有可用的 page target")
    if match:
        pages = [t for t in pages if match in (t.get("url") or "")]
        if not pages:
            raise SystemExit(f"没有 url 匹配 {match} 的页面")
    return pages[0]


def evaluate(ws_url, expr, timeout=30):
    ws = websocket.create_connection(ws_url, timeout=timeout)
    try:
        ws.send(json.dumps({
            "id": 1,
            "method": "Runtime.evaluate",
            "params": {
                "expression": expr,
                "returnByValue": True,
                "awaitPromise": True,
                "userGesture": True,
            },
        }))
        while True:
            msg = json.loads(ws.recv())
            if msg.get("id") == 1:
                return msg
    finally:
        ws.close()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--match", default="")
    ap.add_argument("--expr", default="")
    ap.add_argument("--expr-file", default="")
    args = ap.parse_args()

    expr = args.expr
    if args.expr_file:
        expr = open(args.expr_file, encoding="utf-8").read()
    if not expr:
        raise SystemExit("需要 --expr 或 --expr-file")

    t = pick(args.match)
    res = evaluate(t["webSocketDebuggerUrl"], expr)
    if "exceptionDetails" in res.get("result", {}):
        print(json.dumps(res["result"]["exceptionDetails"], ensure_ascii=False, indent=1))
        sys.exit(2)
    value = res.get("result", {}).get("result", {}).get("value")
    print(json.dumps(value, ensure_ascii=False, indent=1) if not isinstance(value, str) else value)


if __name__ == "__main__":
    main()
