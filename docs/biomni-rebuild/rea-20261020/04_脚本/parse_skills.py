# -*- coding: utf-8 -*-
"""parse_skills.py —— 解析 /v2/know-how/all-skills，输出技能库清单 + 定位 HPC/Nextflow 相关技能"""
import json, io, collections

d = json.load(io.open('D:/Bioserver/_rea_web/api-pull-json/v2_know_how_all_skills_include_user_true.json', encoding='utf-8'))
sk = d['skills']
O = io.open('D:/Bioserver/_rea_web/skills_catalog.txt', 'w', encoding='utf-8')
def w(s=''):
    O.write(s + '\n'); print(s)

w('Biomni 技能库 (GET /v2/know-how/all-skills?include_user=true)')
w('  system_count=%s  user_count=%s  total=%s  实际返回=%d' % (
    d.get('system_count'), d.get('user_count'), d.get('total'), len(sk)))
w('')

# 分类统计
cat = collections.Counter(s.get('category') or '(none)' for s in sk)
w('== 分类分布 ==')
for c, n in cat.most_common():
    w('  %3d  %s' % (n, c))
w('')

own = collections.Counter(s.get('owner_type') for s in sk)
w('== owner_type ==')
for c, n in own.most_common():
    w('  %3d  %s' % (n, c))
w('')

# 关键词定位
KW = ['hpc', 'nextflow', 'nf-core', 'pipeline', 'workflow', 'batch', 'cluster',
      'gpu', 'sandbox', 'rna', 'seq', 'scanpy', 'seurat', 'single-cell', 'singlecell',
      'deseq', 'omics', 'bio', 'genome', 'variant', 'protein', 'alphaFold', 'blast']
w('== 关键词命中技能 ==')
seen = set()
for kw in KW:
    hits = [s for s in sk if kw.lower() in ((s.get('name') or '') + ' ' + (s.get('description') or '') + ' ' + ' '.join(s.get('keywords') or [])).lower()]
    if not hits:
        continue
    w('')
    w('--- %s  (%d) ---' % (kw, len(hits)))
    for s in hits[:12]:
        if s['id'] in seen:
            continue
        seen.add(s['id'])
        w('  %-34s | %-22s | %s' % (s['id'], (s.get('name') or '')[:22], (s.get('description') or '')[:90]))
w('')

# 三个硬编码的 HPC 技能
w('')
w('== 前端硬编码的流水线技能 (module 1100) ==')
for k, sid in [('moduleAuthor(nf-core 模块索引)', 'skill_a17672704d3aebe3732a6019c9abf454'),
               ('fromAnalysis(nextflow-from-analysis)', 'skill_3b0f28f5e91e373bd891d0fcc1078bde'),
               ('hpcValidate(HPC 校验)', 'skill_d4b0864d45f94e9f8e11e696a7908ea5')]:
    m = [s for s in sk if s['id'] == sid]
    if m:
        s = m[0]
        w('  %s' % k)
        w('    id      : %s' % s['id'])
        w('    name    : %s' % s.get('name'))
        w('    category: %s' % s.get('category'))
        w('    owner   : %s' % s.get('owner_type'))
        w('    desc    : %s' % (s.get('description') or ''))
        w('    keywords: %s' % ', '.join(s.get('keywords') or []))
        w('    default_message: %s' % (s.get('default_message') or '')[:300])
    else:
        w('  %s -> %s  *** 不在返回列表中 ***' % (k, sid))
w('')

# 全量清单
w('')
w('=' * 78)
w('== 全量技能清单 (%d) ==' % len(sk))
w('=' * 78)
w('%-34s | %-30s | %-14s | %s' % ('id', 'name', 'category', 'owner'))
for s in sorted(sk, key=lambda x: ((x.get('category') or ''), (x.get('name') or ''))):
    w('%-34s | %-30s | %-14s | %s' % (s['id'], (s.get('name') or '')[:30], (s.get('category') or '')[:14], s.get('owner_type')))

O.close()
print('\nWROTE skills_catalog.txt')
