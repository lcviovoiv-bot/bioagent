"""Offline import smoke only; never constructs A1 or grants execution authority."""
from pathlib import Path
import os,sys,json,importlib.util,importlib.metadata,traceback
root=Path(r'D:\BioAgent-deps-20261103')
source=Path(r'E:\ResDomain\BioGeniusIntegration\upstream\biomni')
keep={k:v for k,v in os.environ.items() if k.upper() in {'SYSTEMROOT','WINDIR','TEMP','TMP'}}
os.environ.clear();os.environ.update(keep)
os.environ['PYTHONDONTWRITEBYTECODE']='1'
def audit(event,args):
    if event in {'socket.connect','socket.bind','subprocess.Popen','os.system'}:
        raise RuntimeError('offline_import_prohibited_side_effect:'+event)
sys.addaudithook(audit)
import dotenv
dotenv.load_dotenv=lambda *args,**kwargs:False
result={'scope':'Windows controller import only, not production runtime','sourceLockPreviouslyVerified':True,'networkAndSubprocessDenied':True,'dotenvLoadingDisabled':True,'agentConstructed':False,'providerCalled':False,'productionChanged':False}
try:
    spec=importlib.util.spec_from_file_location('biomni',source/'biomni/__init__.py',submodule_search_locations=[str(source/'biomni')])
    module=importlib.util.module_from_spec(spec);sys.modules['biomni']=module;spec.loader.exec_module(module)
    from biomni.agent import A1
    result['importPassed']=True;result['entryPoint']=A1.__module__+'.'+A1.__name__
    result['versions']={n:importlib.metadata.version(n) for n in ('pandas','langchain','langgraph','langchain-core','langchain-openai','pydantic')}
except Exception as exc:
    result['importPassed']=False;result['errorType']=type(exc).__name__;result['error']=str(exc);result['traceback']=traceback.format_exc()
(root/'evidence/a1-controller-import-validation.json').write_text(json.dumps(result,indent=2),encoding='utf-8')
print(json.dumps(result));sys.exit(0 if result['importPassed'] else 1)
