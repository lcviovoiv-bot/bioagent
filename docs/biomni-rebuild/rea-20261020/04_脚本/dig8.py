# -*- coding: utf-8 -*-
"""
dig8.py —— 第7轮静态深挖：把 allsrc.js 里剩余未枚举的 API 面一次性扫出来
  1) 全量 /v2/ 路径字面量清单（去重 + 计数）
  2) 计费/额度相关关键词
  3) GPU / sandbox 相关
  4) 自定义流水线 (pipeline_files / main.nf)
  5) 流水线检索 (search_pipelines)
"""
import re, io, sys, collections

SRC = io.open('D:/Bioserver/_rea_web/allsrc.js', encoding='utf-8', errors='replace').read()
print('bundle chars =', len(SRC))

OUT = io.open('D:/Bioserver/_rea_web/dig8.out', 'w', encoding='utf-8')
def w(s=''):
    OUT.write(s + '\n')
    print(s)

# ---------- 1) 全量 /v2/ 路径 ----------
paths = collections.Counter()
for m in re.finditer(r'["\'`](/v2/[A-Za-z0-9_\-/\{\}\.\$]{2,80})["\'`]', SRC):
    paths[m.group(1)] += 1
# 拼接式: "/v2/agent/".concat(x)."/xxx"  -> 抓 "/xxx" 片段
segs = collections.Counter()
for m in re.finditer(r'concat\([A-Za-z0-9_$]+\)\s*,\s*"(/[A-Za-z0-9_\-/]{2,60})"', SRC):
    segs[m.group(1)] += 1
for m in re.finditer(r'"(/[A-Za-z0-9_\-/]{3,60})"\)\s*,\s*\{method:', SRC):
    segs[m.group(1)] += 1

w('=' * 78)
w('[1] /v2/ 字面量路径  (共 %d 个唯一)' % len(paths))
w('=' * 78)
for p, c in paths.most_common():
    w('  %4d  %s' % (c, p))

w('')
w('=' * 78)
w('[1b] 拼接式路径片段 (concat(...)."/xxx")  (共 %d 个唯一)' % len(segs))
w('=' * 78)
for p, c in segs.most_common():
    w('  %4d  %s' % (c, p))

# ---------- 2) 计费 / 额度 ----------
w('')
w('=' * 78)
w('[2] billing / credit / usage / quota / subscription 命中')
w('=' * 78)
KW2 = ['billing', 'credit', 'usage', 'quota', 'subscription', 'invoice', 'stripe', 'payment', 'plan_', 'token_cost', 'cost']
for kw in KW2:
    hits = [m.start() for m in re.finditer(kw, SRC, re.I)]
    if not hits:
        continue
    w('')
    w('--- %s  (%d 命中) ---' % (kw, len(hits)))
    seen = set()
    for h in hits[:400]:
        a = max(0, h - 130)
        b = min(len(SRC), h + 130)
        snip = SRC[a:b].replace('\n', ' ')
        key = snip[:60]
        if key in seen:
            continue
        seen.add(key)
        w('   ...%s...' % snip)
        if len(seen) >= 25:
            break

# ---------- 3) GPU / sandbox ----------
w('')
w('=' * 78)
w('[3] gpu / sandbox 命中')
w('=' * 78)
for kw in ['gpu', 'sandbox']:
    hits = [m.start() for m in re.finditer(kw, SRC, re.I)]
    w('')
    w('--- %s (%d 命中) ---' % (kw, len(hits)))
    seen = set()
    for h in hits[:600]:
        a = max(0, h - 140); b = min(len(SRC), h + 140)
        snip = SRC[a:b].replace('\n', ' ')
        key = snip[:60]
        if key in seen:
            continue
        seen.add(key)
        w('   ...%s...' % snip)
        if len(seen) >= 30:
            break

# ---------- 4) 自定义流水线 ----------
w('')
w('=' * 78)
w('[4] pipeline_files / main.nf / custom pipeline')
w('=' * 78)
for kw in ['pipeline_files', 'main.nf', 'custom_pipeline', 'nextflow_schema', 'custom pipeline']:
    hits = [m.start() for m in re.finditer(re.escape(kw), SRC, re.I)]
    w('')
    w('--- %s (%d 命中) ---' % (kw, len(hits)))
    seen = set()
    for h in hits[:200]:
        a = max(0, h - 220); b = min(len(SRC), h + 220)
        snip = SRC[a:b].replace('\n', ' ')
        key = snip[:60]
        if key in seen:
            continue
        seen.add(key)
        w('   ...%s...' % snip)
        if len(seen) >= 20:
            break

# ---------- 5) 流水线检索 ----------
w('')
w('=' * 78)
w('[5] search_pipelines / pipeline search 检索后端')
w('=' * 78)
for kw in ['search_pipelines', 'searchPipelines', 'pipeline_search', 'search-pipelines']:
    hits = [m.start() for m in re.finditer(re.escape(kw), SRC, re.I)]
    w('')
    w('--- %s (%d 命中) ---' % (kw, len(hits)))
    seen = set()
    for h in hits[:200]:
        a = max(0, h - 300); b = min(len(SRC), h + 500)
        snip = SRC[a:b].replace('\n', ' ')
        key = snip[:60]
        if key in seen:
            continue
        seen.add(key)
        w('   ...%s...' % snip)
        if len(seen) >= 15:
            break

OUT.close()
print('\nWROTE dig8.out')
