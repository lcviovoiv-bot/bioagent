import subprocess,json,hashlib,pathlib
repo=pathlib.Path('D:/Bioserver/biogenius'); out=pathlib.Path('D:/Bioserver/_tmp/biomni-audit-20261105'); rev='614f223784f3dc48daa777192fe4237ca8aca1b7'
def git(*args): return subprocess.check_output(['git','-C',str(repo),*args])
rows=[]
for line in git('ls-tree','-r','-z',rev,'docs/biomni-rebuild','upstream/biomni','services/biomni-worker').split(b'\0'):
 if not line: continue
 meta,p=line.split(b'\t',1); mode,typ,oid=meta.decode().split(); p=p.decode(); data=git('cat-file','blob',oid) if typ=='blob' else b''
 rows.append(dict(path=p,blob=oid,size=len(data),sha256=hashlib.sha256(data).hexdigest(),kind=typ))
(out/'source-inventory.json').write_text(json.dumps(dict(revision=rev,assets=rows),ensure_ascii=False,indent=2),encoding='utf8')
tasks=json.loads(git('show',rev+':docs/biomni-rebuild/production-plan-20261030/task-contracts.json'))
(out/'inherited-task-contracts.json').write_text(json.dumps(tasks,ensure_ascii=False,indent=2),encoding='utf8')
print(json.dumps({'assets':len(rows),'tasks':len(tasks['tasks']),'revision':rev}))
