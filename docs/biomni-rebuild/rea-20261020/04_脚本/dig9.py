# -*- coding: utf-8 -*-
"""dig9.py —— 第7轮：billing 常量模块 24039 + pipelines/catalog + GPU + 检索"""
import io, re

S = io.open('D:/Bioserver/_rea_web/allsrc.js', encoding='utf-8', errors='replace').read()
O = io.open('D:/Bioserver/_rea_web/dig9.out', 'w', encoding='utf-8')
def w(s=''):
    O.write(s + '\n')

def pretty(x, n=16000):
    x = x[:n]
    x = x.replace(';', ';\n').replace('async function', '\nasync function')
    x = re.sub(r'(function [A-Za-z0-9_$]+\()', r'\n\1', x)
    return x

# ---- A: 模块 24039 充值常量 ----
w('=' * 78)
w('[A] 模块 24039 —— credits 充值 / 预算常量与校验')
w('=' * 78)
i = S.find('24039:(e,t,n)=>')
if i < 0:
    i = S.find('24039:')
w(pretty(S[i:i + 9000]) if i >= 0 else 'NOT FOUND')
w('')

# ---- B: pipelines/catalog ----
w('=' * 78)
w('[B] /v2/pipelines/catalog 客户端')
w('=' * 78)
for m in re.finditer(r'pipelines/catalog', S):
    a = max(0, m.start() - 1800); b = min(len(S), m.start() + 2500)
    w('---- hit @%d ----' % m.start())
    w(pretty(S[a:b], 6000))
    w('')

# ---- C: GPU sandbox 客户端 ----
w('=' * 78)
w('[C] gpu-sandbox / gpu-machine 客户端')
w('=' * 78)
seen = set()
for m in re.finditer(r'gpu[-_]sandbox|gpuSandboxes|gpu[-_]machine', S, re.I):
    a = max(0, m.start() - 900); b = min(len(S), m.start() + 1200)
    sn = S[a:b]
    k = sn[:80]
    if k in seen:
        continue
    seen.add(k)
    w('---- hit @%d ----' % m.start())
    w(pretty(sn, 3000))
    if len(seen) >= 8:
        break
w('')

# ---- D: 流水线检索 ----
w('=' * 78)
w('[D] 流水线检索 search / catalog / registry')
w('=' * 78)
seen = set()
for kw in ['search_pipelines', 'searchPipelines', 'pipelines/search', 'pipeline_catalog', 'catalog']:
    for m in re.finditer(re.escape(kw), S, re.I):
        a = max(0, m.start() - 700); b = min(len(S), m.start() + 1400)
        sn = S[a:b]
        k = sn[:80]
        if k in seen:
            continue
        seen.add(k)
        w('---- %s @%d ----' % (kw, m.start()))
        w(pretty(sn, 3000))
        if len(seen) >= 14:
            break
    if len(seen) >= 14:
        break

O.close()
print('OK, dig9.out')
