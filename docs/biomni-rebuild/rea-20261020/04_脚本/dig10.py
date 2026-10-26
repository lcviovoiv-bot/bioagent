# -*- coding: utf-8 -*-
"""dig10.py —— 第7轮：know-how/skills 客户端 + catalog 过滤逻辑 + gpu-sandboxes + models"""
import io, re

S = io.open('D:/Bioserver/_rea_web/allsrc.js', encoding='utf-8', errors='replace').read()
O = io.open('D:/Bioserver/_rea_web/dig10.out', 'w', encoding='utf-8')
def w(s=''):
    O.write(s + '\n')
def pretty(x, n=9000):
    x = x[:n].replace(';', ';\n').replace('async function', '\nasync function')
    return re.sub(r'(function [A-Za-z0-9_$]+\()', r'\n\1', x)

def sec(title, pats, back=800, fwd=2200, limit=10, n=4000):
    w('=' * 78); w('[%s]' % title); w('=' * 78)
    seen = set()
    for pat in pats:
        for m in re.finditer(pat, S, re.I):
            a = max(0, m.start() - back); b = min(len(S), m.start() + fwd)
            sn = S[a:b]
            if sn[:90] in seen:
                continue
            seen.add(sn[:90])
            w('---- %s @%d ----' % (pat, m.start()))
            w(pretty(sn, n))
            if len(seen) >= limit:
                w(''); return
    w('')

sec('A. know-how/skills 接口族', [r'know-how/skills/'], back=600, fwd=1400, limit=10)
sec('B. catalog 消费 / 过滤 (aG, pipeline-module-index)',
    [r'pipeline-module-index', r'n\.aG\(\)', r'\.aG\(\)'], back=1500, fwd=3000, limit=8)
sec('C. gpu-sandboxes / machines 客户端',
    [r'gpu-sandboxes', r'/machines', r'background-processes'], back=700, fwd=1500, limit=10)
sec('D. model-profiles / models 列表',
    [r'model-profiles', r'/v2/models', r'available-models'], back=600, fwd=1500, limit=8)
sec('E. iteration / limits / credits 额度字段',
    [r'daily_remaining', r'monthly_remaining', r'credit_usage', r'budget_credits', r'credits_remaining'],
    back=500, fwd=1200, limit=10)
sec('F. hpc 相关 skill id / nextflow-from-analysis',
    [r'skill_[0-9a-f]{16,}', r'nextflow-from-analysis', r'hpcValidate'], back=400, fwd=1000, limit=8)

O.close()
print('OK dig10.out')
