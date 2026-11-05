import ast,subprocess,pathlib,json,csv,io,hashlib
r='D:/Bioserver/biogenius';rev='614f223784f3dc48daa777192fe4237ca8aca1b7';o=pathlib.Path('D:/Bioserver/_tmp/biomni-audit-20261105')
def g(*a):return subprocess.check_output(['git','-C',r,*a])
paths=g('-c','core.quotepath=false','ls-tree','-r','--name-only',rev,'upstream/biomni/biomni').decode().splitlines()
funcs=[];schemas=[];errors=[]
for path in paths:
 if not path.endswith('.py'):continue
 raw=g('show',rev+':'+path).decode('utf-8-sig')
 try:tree=ast.parse(raw)
 except Exception as e:errors.append([path,str(e)]);continue
 for node in tree.body:
  if isinstance(node,(ast.FunctionDef,ast.AsyncFunctionDef)):
   funcs.append(dict(path=path,name=node.name,line=node.lineno,end=node.end_lineno,signature=ast.unparse(node.args),doc=(ast.get_docstring(node) or '')[:1500],functionSha256=hashlib.sha256(ast.get_source_segment(raw,node).encode()).hexdigest(),calls=sorted(set(ast.unparse(x.func) for x in ast.walk(node) if isinstance(x,ast.Call)))[:100]))
  if isinstance(node,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='description' for t in node.targets):
   try:
    val=ast.literal_eval(node.value)
    if isinstance(val,list):schemas.extend(dict(path=path,schema=x) for x in val if isinstance(x,dict))
   except Exception as e:errors.append([path,'description literal: '+str(e)])
m=list(csv.DictReader(io.StringIO(g('show',rev+':docs/biomni-parity/matrix.csv').decode('utf-8-sig'))))
by={f['name']:f for f in funcs if '/tool/' in f['path']};work=[]
for n,row in enumerate(m,1):
 f=by.get(row['tool']);work.append({'id':f'TOOL-{n:03d}','tool':row['tool'],'domain':row['domain'],'historicalAssessment':row['coverage'],'historicalGap':row['gap'],'existingCodeClaim':row['code'],'existingSkuClaim':row['sku'],'upstreamFunction':f,'reviewStatus':'AST located, per-function semantic equivalence not adjudicated','steps':['读取锁定上游函数和schema，列参数/默认/返回/异常/外部依赖','追踪既有code声明是否实际接入API与agent，记录真实符号和调用链','核对资源/许可；可复用优先移植原函数，重写须独立对照','逐参数实现缺口，不用简化输出冒充具名算法','在隔离环境验证成功/错误/超时/取消/重试，核验真实产物字节','绑定候选SHA、环境、输入hash与结果，独立审查后升级validated']})
(o/'upstream-functions.json').write_text(json.dumps({'revision':rev,'functions':funcs,'schemas':schemas,'parseIssues':errors},ensure_ascii=False,indent=2),encoding='utf8')
(o/'tool-execution-workitems.json').write_text(json.dumps({'revision':rev,'note':'264历史混合映射不作为工具分母；未找到函数可能是平台行为或命名不一致，需重定位。code字段保留历史声明，不能当本轮已核实。','items':work},ensure_ascii=False,indent=2),encoding='utf8')
print(json.dumps({'functions':len(funcs),'schemas':len(schemas),'workitems':len(work),'located':sum(bool(x['upstreamFunction']) for x in work),'issues':len(errors)}))

