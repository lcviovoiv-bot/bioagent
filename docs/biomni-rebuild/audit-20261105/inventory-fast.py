import subprocess,json,hashlib,pathlib
r='D:/Bioserver/biogenius';rev='614f223784f3dc48daa777192fe4237ca8aca1b7';o=pathlib.Path('D:/Bioserver/_tmp/biomni-audit-20261105')
raw=subprocess.check_output(['git','-C',r,'ls-tree','-r','-z',rev,'docs/biomni-rebuild','docs/biomni-parity','upstream/biomni','services/biomni-worker'])
items=[]
for line in raw.split(b'\0'):
 if not line:continue
 m,p=line.split(b'\t',1);mode,typ,oid=m.decode().split()
 if typ=='blob':items.append((p.decode(),oid))
p=subprocess.Popen(['git','-C',r,'cat-file','--batch'],stdin=subprocess.PIPE,stdout=subprocess.PIPE)
rows=[]
for name,oid in items:
 p.stdin.write((oid+'\n').encode());p.stdin.flush();h=p.stdout.readline().split();n=int(h[2]);b=p.stdout.read(n);p.stdout.read(1)
 rows.append({'path':name,'blob':oid,'size':n,'sha256':hashlib.sha256(b).hexdigest()})
p.stdin.close();p.wait()
(o/'fixed-source-inventory.json').write_text(json.dumps({'revision':rev,'assets':rows},ensure_ascii=False,indent=2),encoding='utf8')
print(len(rows),'assets hashed')
