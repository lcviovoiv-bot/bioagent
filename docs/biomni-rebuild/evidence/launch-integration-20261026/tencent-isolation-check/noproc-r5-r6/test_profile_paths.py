import ast,tempfile,types,unittest
from pathlib import Path
ROOT=Path(__file__).parent
NAME='biogenius-isolation-check-c0465ef9'
EXPECTED=Path('/etc/apparmor.d/biogenius-isocheck-c0465ef9')
def assigned(text,name,scope):
    tree=ast.parse(text)
    node=next(n for n in tree.body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id==name for t in n.targets))
    return eval(compile(ast.Expression(node.value),'path-constant','eval'),{'Path':Path,'__builtins__':{}},scope)
def paths():
    driver=(ROOT/'run-once.py').read_text(encoding='utf-8')
    start=(ROOT/'start-check.py').read_text(encoding='utf-8')
    unload=(ROOT/'unload-profile.py').read_text(encoding='utf-8')
    post=(ROOT.parent/'biomni-isolation-review-20261026/approved-inspect-noproc-r6.sh').read_text(encoding='utf-8').split("<<'PY'\n",1)[1].rsplit('\nPY',1)[0]
    return [assigned(driver,'PROFILE',{'NAME':NAME}),assigned(start,'profile',{'pathlib':types.SimpleNamespace(Path=Path)}),assigned(unload,'PROFILE',{}),assigned(post,'profile',{})]
class PathTests(unittest.TestCase):
    def test_all_four_scripts_use_the_exact_same_profile(self):
        self.assertEqual(paths(),[EXPECTED]*4)
        driver=(ROOT/'run-once.py').read_text(encoding='utf-8')
        self.assertEqual(assigned(driver,'MISNAMED',{'NAME':NAME}),Path('/etc/apparmor.d')/NAME)
    def test_load_gate_and_unload_share_one_simulated_file(self):
        load,start,unload,post=paths()
        with tempfile.TemporaryDirectory() as temporary:
            def local(path): return Path(temporary)/path.name
            local(load).write_bytes(b'fixed-profile')
            self.assertEqual(local(start).read_bytes(),b'fixed-profile')
            local(unload).rename(Path(temporary)/'archived-profile')
            self.assertFalse(local(post).exists())
    def test_existing_or_dangling_paths_refuse_before_start(self):
        tree=ast.parse((ROOT/'run-once.py').read_text(encoding='utf-8'))
        node=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='require_profile_absence')
        for role in ('PROFILE','MISNAMED'):
            for exists,symlink in ((True,False),(False,True)):
                empty=types.SimpleNamespace(exists=lambda:False,is_symlink=lambda:False)
                scope={'labels':lambda:[],'PROFILE':empty,'MISNAMED':empty}
                scope[role]=types.SimpleNamespace(exists=lambda:exists,is_symlink=lambda:symlink)
                exec(compile(ast.Module(body=[node],type_ignores=[]),'absence-guard','exec'),scope)
                with self.assertRaises(AssertionError): scope['require_profile_absence']()
    def test_archive_constants_are_revision_six(self):
        expected='archive-noproc-r6-998877118d27'
        state=Path('/var/lib')/NAME
        driver=(ROOT/'run-once.py').read_text(encoding='utf-8')
        self.assertEqual(assigned(driver,'ARCHIVE',{'STATE':state}),state/expected)
        txn=(ROOT/'transaction.py').read_text(encoding='utf-8')
        self.assertEqual(assigned(txn,'ARCHIVE_NAME',{}),expected)
        unload=(ROOT/'unload-profile.py').read_text(encoding='utf-8')
        self.assertIn(expected,unload)
        self.assertNotIn('archive-noproc-r5-',unload)
if __name__=='__main__': unittest.main()
