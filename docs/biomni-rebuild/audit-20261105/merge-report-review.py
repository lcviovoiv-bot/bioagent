import json,pathlib,collections
p=pathlib.Path('D:/Bioserver/_tmp/biomni-audit-20261105'); ip=p/'report-reading-index.json'; idx=json.loads(ip.read_text(encoding='utf-8-sig')); er=json.loads((p/'early-review.json').read_text(encoding='utf-8-sig'))
early={x['path']:x for x in er['records']}; assert len(early)==46
add={'rnaseq源码级process全集验证':'上游115 process别名、80模块，归一观测36模块。缺原始run JSON，名称匹配不能证明运行实现或容器相同。', '模块静态字段与真实运行交叉验证':'人工目录命中32/34订正33/34。MAKE_TRANSCRIPTS_FASTA是rsem alias，目录字段与运行证据分开。', '目录准确性审计':'2211历史TSV对上游master，后续2204。缺新模块和保留旧名无法唯一推知快照日期或同步算法。'}
used=0
for row in idx['reports']:
    path=row['path']
    if path in early:
        e=early[path]; row.update(readingStatus='reviewed_early_body_findings',judgment=e['finding'],evidenceLevel=e['evidence_level'],correctionOrGap=e['correction_or_gap'],executionPackages=e['execution_package']); used+=1
    for k,v in add.items():
        if '/rea-20261103/' in path and k in path: row.update(readingStatus='full_text_read_by_main',judgment=v)
assert used==46
assert len(idx['reports'])==len({r['path'] for r in idx['reports']})==159
assert all(r['judgment'] and not r['readingStatus'].startswith('pending') for r in idx['reports'])
ip.write_text(json.dumps(idx,ensure_ascii=False,indent=2),encoding='utf8')
print(collections.Counter(r['readingStatus'] for r in idx['reports']))
