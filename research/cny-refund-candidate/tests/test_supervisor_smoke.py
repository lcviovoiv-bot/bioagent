import importlib.util,json,os,pathlib,subprocess,sys,tempfile,time,unittest
SUPERVISOR=pathlib.Path(__file__).resolve().parents[1]/'scripts/refund-supervisor.py'
DRIVER='''import importlib.util,os,pathlib,sys,time
s=importlib.util.spec_from_file_location("supervisor",sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
os.environ["CNY_REFUND_ENTRY_MONO"]=str(time.monotonic())
sys.exit(m.run(pathlib.Path(sys.argv[2]),pathlib.Path(sys.argv[2])/"scripts/tianhe-refund-go-pg.sbatch",sys.argv[3],active_seconds=.6,grace_seconds=.6,reap_seconds=3))'''
class Smoke(unittest.TestCase):
 def exercise(self,worker,expected):
  with tempfile.TemporaryDirectory(prefix='refund-supervisor-smoke-') as d:
   root=pathlib.Path(d);(root/'scripts').mkdir();(root/'scripts/tianhe-refund-go-pg.sbatch').write_text(worker)
   p=subprocess.run([sys.executable,'-I','-c',DRIVER,str(SUPERVISOR),d,'123'],timeout=12,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
   receipt=json.loads((root/'cny-refund-supervisor-123.json').read_text());self.assertEqual(receipt['outcome'],expected,(p.stdout,p.stderr,receipt));return receipt,p.returncode
 def test_success(self):
  r,code=self.exercise("printf '%s\\n' '{\"jobId\":\"123\",\"test\":\"passed\",\"cleanup\":true,\"exit\":0}' > cny-refund-result-123.json\n",'passed');self.assertEqual(code,0)
 def test_worker_failure(self):
  r,code=self.exercise("printf '%s\\n' '{\"jobId\":\"123\",\"test\":\"not_run\",\"cleanup\":true,\"exit\":1}' > cny-refund-result-123.json; exit 1\n",'failed_or_unknown');self.assertEqual(r['workerExit'],1);self.assertTrue(r['workerCleanupVerified']);self.assertNotEqual(code,0)
 def test_exception_receipt(self):
  with tempfile.TemporaryDirectory(prefix='refund-supervisor-smoke-') as d:
   root=pathlib.Path(d);(root/'scripts').mkdir();(root/'scripts/tianhe-refund-go-pg.sbatch').write_text('exit 1\n')
   driver=DRIVER.replace('os.environ["CNY_REFUND_ENTRY_MONO"]', 'm.set_subreaper=lambda: (_ for _ in ()).throw(RuntimeError())\nos.environ["CNY_REFUND_ENTRY_MONO"]')
   p=subprocess.run([sys.executable,'-I','-c',driver,str(SUPERVISOR),d,'123'],timeout=12,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
   r=json.loads((root/'cny-refund-supervisor-123.json').read_text());self.assertEqual(r['outcome'],'supervisor_error',(p.stdout,p.stderr));self.assertFalse(r['workerCleanupVerified']);self.assertNotEqual(p.returncode,0)
 def test_exception_after_worker_start(self):
  with tempfile.TemporaryDirectory(prefix='refund-supervisor-smoke-') as d:
   root=pathlib.Path(d);(root/'scripts').mkdir();(root/'scripts/tianhe-refund-go-pg.sbatch').write_text('exit 1\n')
   driver=DRIVER.replace('os.environ["CNY_REFUND_ENTRY_MONO"]', 'm.group_live=lambda pid: (_ for _ in ()).throw(RuntimeError())\nos.environ["CNY_REFUND_ENTRY_MONO"]')
   p=subprocess.run([sys.executable,'-I','-c',driver,str(SUPERVISOR),d,'123'],timeout=12,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
   r=json.loads((root/'cny-refund-supervisor-123.json').read_text());self.assertEqual(r['outcome'],'supervisor_error',(p.stdout,p.stderr));self.assertFalse(r['workerCleanupVerified']);self.assertNotEqual(p.returncode,0)
 def test_adopted_zombie_without_children_proc_file(self):
  with tempfile.TemporaryDirectory(prefix='refund-supervisor-smoke-') as d:
   root=pathlib.Path(d);(root/'scripts').mkdir()
   worker="python3 -c 'import os; p=os.fork(); os._exit(0)'\nsleep .2\nprintf '%s\\n' '{\"jobId\":\"123\",\"test\":\"not_run\",\"cleanup\":true,\"exit\":1}' > cny-refund-result-123.json\nexit 1\n"
   (root/'scripts/tianhe-refund-go-pg.sbatch').write_text(worker)
   injection='old=pathlib.Path.read_text\ndef read(path,*a,**kw):\n if str(path).endswith("/children"): raise FileNotFoundError()\n return old(path,*a,**kw)\npathlib.Path.read_text=read\n'
   driver=DRIVER.replace('os.environ["CNY_REFUND_ENTRY_MONO"]',injection+'os.environ["CNY_REFUND_ENTRY_MONO"]')
   p=subprocess.run([sys.executable,'-I','-c',driver,str(SUPERVISOR),d,'123'],timeout=12,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
   r=json.loads((root/'cny-refund-supervisor-123.json').read_text());self.assertEqual(r['outcome'],'failed_or_unknown',(p.stdout,p.stderr,r));self.assertEqual(r['workerExit'],1);self.assertEqual(r['adoptedRemaining'],0);self.assertTrue(r['workerCleanupVerified']);self.assertFalse(r['forcedKill'])
 def test_proc_esrch_race(self):
  with tempfile.TemporaryDirectory(prefix='refund-supervisor-smoke-') as d:
   root=pathlib.Path(d);(root/'scripts').mkdir();(root/'scripts/tianhe-refund-go-pg.sbatch').write_text('exit 1\n')
   injection='old=pathlib.Path.read_text\nseen=[0]\ndef read(path,*a,**kw):\n if str(path)=="/proc/%d/stat"%os.getpid():\n  seen[0]+=1;raise ProcessLookupError()\n return old(path,*a,**kw)\npathlib.Path.read_text=read\n'
   driver=DRIVER.replace('os.environ["CNY_REFUND_ENTRY_MONO"]',injection+'os.environ["CNY_REFUND_ENTRY_MONO"]')
   driver=driver.replace('sys.exit(m.run(', 'code=m.run(').replace('reap_seconds=3))','reap_seconds=3)\nassert seen[0]>=3, seen\nsys.exit(code)')
   p=subprocess.run([sys.executable,'-I','-c',driver,str(SUPERVISOR),d,'123'],timeout=12,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
   r=json.loads((root/'cny-refund-supervisor-123.json').read_text());self.assertEqual(r['outcome'],'failed_or_unknown',(p.stdout,p.stderr,r));self.assertEqual(r['workerExit'],1);self.assertNotIn('AssertionError',p.stderr)
 def test_proc_permission_failure_is_unknown(self):
  with tempfile.TemporaryDirectory(prefix='refund-supervisor-smoke-') as d:
   root=pathlib.Path(d);(root/'scripts').mkdir();(root/'scripts/tianhe-refund-go-pg.sbatch').write_text('exit 1\n')
   injection='old=pathlib.Path.read_text\ndef read(path,*a,**kw):\n if str(path)=="/proc/%d/stat"%os.getpid(): raise PermissionError()\n return old(path,*a,**kw)\nold_children=m.direct_children\ndef children():\n pathlib.Path.read_text=read\n try: return old_children()\n finally: pathlib.Path.read_text=old\nm.direct_children=children\n'
   driver=DRIVER.replace('os.environ["CNY_REFUND_ENTRY_MONO"]',injection+'os.environ["CNY_REFUND_ENTRY_MONO"]')
   p=subprocess.run([sys.executable,'-I','-c',driver,str(SUPERVISOR),d,'123'],timeout=12,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
   r=json.loads((root/'cny-refund-supervisor-123.json').read_text());self.assertEqual(r['outcome'],'supervisor_error',(p.stdout,p.stderr));self.assertFalse(r['workerCleanupVerified']);self.assertEqual(r['errorType'],'PermissionError');self.assertIn('direct_children:',r['errorLocation'])
 def test_proc_malformed_is_unknown(self):
  with tempfile.TemporaryDirectory(prefix='refund-supervisor-smoke-') as d:
   root=pathlib.Path(d);(root/'scripts').mkdir();(root/'scripts/tianhe-refund-go-pg.sbatch').write_text('exit 1\n')
   injection='old=pathlib.Path.read_text\ndef read(path,*a,**kw):\n if str(path)=="/proc/%d/stat"%os.getpid(): return "invalid"\n return old(path,*a,**kw)\npathlib.Path.read_text=read\n'
   driver=DRIVER.replace('os.environ["CNY_REFUND_ENTRY_MONO"]',injection+'os.environ["CNY_REFUND_ENTRY_MONO"]')
   p=subprocess.run([sys.executable,'-I','-c',driver,str(SUPERVISOR),d,'123'],timeout=12,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
   r=json.loads((root/'cny-refund-supervisor-123.json').read_text());self.assertEqual(r['outcome'],'supervisor_error',(p.stdout,p.stderr));self.assertEqual(r['errorType'],'RuntimeError');self.assertFalse(r['workerCleanupVerified'])
 def test_pidfd_unavailable_adopted_process(self):
  with tempfile.TemporaryDirectory(prefix='refund-supervisor-smoke-') as d:
   root=pathlib.Path(d);(root/'scripts').mkdir();(root/'scripts/tianhe-refund-go-pg.sbatch').write_text('setsid sleep 10 &\nsleep .1\nexit 1\n')
   injection='old_signal=m.signal_adopted\nclass Call:\n def __call__(self,*a):\n  m.ctypes.set_errno(m.errno.ENOSYS);return -1\nclass Lib:\n syscall=Call()\ndef fallback(pid,sig):\n old=m.ctypes.CDLL;m.ctypes.CDLL=lambda *a,**kw: Lib()\n try: return old_signal(pid,sig)\n finally: m.ctypes.CDLL=old\nm.signal_adopted=fallback\n'
   driver=DRIVER.replace('os.environ["CNY_REFUND_ENTRY_MONO"]',injection+'os.environ["CNY_REFUND_ENTRY_MONO"]')
   p=subprocess.run([sys.executable,'-I','-c',driver,str(SUPERVISOR),d,'123'],timeout=12,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
   r=json.loads((root/'cny-refund-supervisor-123.json').read_text());self.assertEqual(r['outcome'],'failed_or_unknown',(p.stdout,p.stderr,r));self.assertTrue(r['forcedKill']);self.assertTrue(r['signalsOk']);self.assertEqual(r['adoptedRemaining'],0)
 def test_deadline(self):
  r,code=self.exercise('sleep 10\n','deadline');self.assertNotEqual(code,0)
 def test_kill(self):
  r,code=self.exercise("trap '' TERM\nsleep 10\n",'deadline');self.assertTrue(r['forcedKill']);self.assertNotEqual(code,0)
 def test_remaining_child(self):
  r,code=self.exercise("sleep 10 &\nprintf '%s\\n' '{\"jobId\":\"123\",\"test\":\"passed\",\"cleanup\":true,\"exit\":0}' > cny-refund-result-123.json\n",'failed_or_unknown');self.assertTrue(r['forcedKill']);self.assertNotEqual(code,0)
if __name__=='__main__':unittest.main()
