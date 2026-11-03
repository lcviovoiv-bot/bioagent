from pathlib import Path
import ast, hashlib, json, textwrap
root=Path(r'D:\BioAgent-closing-seal-clean-v2-20261102')
new=Path(__file__).with_name('biomni-integration.yml').read_text()
baseline=Path(r'D:\BioAgent-closing-seal-workflow-20261102\biomni-integration.yml').read_text()
start=new.index('      - name: Model registration and durable ledger boundaries\n')
end=new.index('      - name: Broker, custody, ledger and scientific contracts\n',start)
assert new[:start]+new[end:]==baseline
code=textwrap.dedent(new[start:end].split('        run: |\n',1)[1])
tree=ast.parse(code)
assignment=next(n for n in tree.body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='patterns' for t in n.targets))
names=ast.literal_eval(assignment.value)
assert len(names)==6 and len(set(names))==6
files=[]
for name in names:
    file=root/'tests'/name
    content=file.read_bytes()
    parsed=ast.parse(content)
    methods=sum(isinstance(n,(ast.FunctionDef,ast.AsyncFunctionDef)) and n.name.startswith('test_') for n in ast.walk(parsed))
    assert methods>0
    files.append({'path':'tests/'+name,'sha256':hashlib.sha256(content).hexdigest(),'testMethods':methods})
report={'baseHead':'133c0e029d259da22c40c52ec195e20fa6088d28','onlyChange':'add explicit six-suite model boundary CI step with missing/empty-suite rejection','workflowSha256':hashlib.sha256(Path(__file__).with_name('biomni-integration.yml').read_bytes()).hexdigest(),'pythonBlockCompiles':True,'files':files,'verification':'static selection, syntax and unchanged baseline; runtime Linux verification requires new-head CI','productionChanged':False}
Path(__file__).with_name('validation.json').write_text(json.dumps(report,indent=2))
print(json.dumps(report))
