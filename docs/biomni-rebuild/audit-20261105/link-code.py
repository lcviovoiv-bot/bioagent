import subprocess,json,pathlib,re
r='D:/Bioserver/biogenius';rev='614f223784f3dc48daa777192fe4237ca8aca1b7';o=pathlib.Path('D:/Bioserver/_tmp/biomni-audit-20261105')
d=json.loads((o/'tool-execution-workitems.json').read_text(encoding='utf8')); raw=subprocess.check_output(['git','-C',r,'ls-tree','-r','-z',rev,'src/lib/agent','src/lib/pipelines','pipelines/tianhe','services/biomni-worker','tests']); files={}
p=subprocess.Popen(['git','-C',r,'cat-file','--batch'],stdin=subprocess.PIPE,stdout=subprocess.PIPE)
for line in raw.split(b'\0'):
 if not line:continue
 m,name=line.split(b'\t',1);name=name.decode();mode,typ,oid=m.decode().split()
 if not name.endswith(('.ts','.tsx','.py')):continue
 p.stdin.write((oid+'\n').encode());p.stdin.flush();n=int(p.stdout.readline().split()[2]);b=p.stdout.read(n);p.stdout.read(1);files[name]=b.decode('utf8',errors='replace').splitlines()
p.stdin.close();p.wait()
for x in d['items']:
 refs=[]
 for name,lines in files.items():
  hits=[i+1 for i,s in enumerate(lines) if x['tool'] in s]
  if hits:refs.append({'path':name,'lines':hits[:12],'kind':'text reference; does not alone prove callable implementation'})
 x['fixedSourceReferences']=refs
 x['existingCodePathsVerified']=[name for name in files if name in x['existingCodeClaim']]
(o/'tool-execution-workitems.json').write_text(json.dumps(d,ensure_ascii=False,indent=2),encoding='utf8')
print('source references indexed for',len(d['items']),'items across',len(files),'files')
