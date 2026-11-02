"""Bounded, synthetic pipe tests; no Docker, provider or cleanup claims."""
import hashlib,io,os,subprocess,sys,threading,time,unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
from a1_docker_deadline_stream import DeadlinePipe,DeadlineStreamError
from a1_docker_input_stream import send_sealed,receive_sealed_descriptors
from a1_docker_input_bridge import SealedSnapshot
from a1_docker_sealed import seal_approved_chunks

@unittest.skipUnless(os.name=='posix','POSIX pipe required')
class DeadlineTests(unittest.TestCase):
    def pipe(self):
        r,w=os.pipe()
        def close(fd):
            try: os.close(fd)
            except OSError: pass
        self.addCleanup(close,r);self.addCleanup(close,w);return r,w
    def test_read_timeout_and_cancellation_interrupt(self):
        r,w=self.pipe();stream=DeadlinePipe(r,direction='read',timeout=.05);self.addCleanup(stream.close)
        with self.assertRaisesRegex(DeadlineStreamError,'stream_timeout'):stream.read(1)
        other=DeadlinePipe(r,direction='read',timeout=5);self.addCleanup(other.close);seen=[]
        def run():
            try:other.read(1)
            except DeadlineStreamError as e:seen.append(str(e))
        t=threading.Thread(target=run);t.start();time.sleep(.02);other.cancel();t.join(1)
        self.assertFalse(t.is_alive());self.assertEqual(seen,['stream_cancelled'])
    def test_full_pipe_write_cancel_and_timeout(self):
        r,w=self.pipe();os.set_blocking(w,False)
        while True:
            try:os.write(w,b'x'*4096)
            except BlockingIOError:break
        stream=DeadlinePipe(w,direction='write',timeout=.05);self.addCleanup(stream.close)
        with self.assertRaisesRegex(DeadlineStreamError,'stream_timeout'):stream.write(b'x')
        other=DeadlinePipe(w,direction='write',timeout=5);self.addCleanup(other.close);seen=[]
        def run():
            try:other.write(b'x')
            except DeadlineStreamError as e:seen.append(str(e))
        t=threading.Thread(target=run);t.start();time.sleep(.02);other.cancel();t.join(1)
        self.assertFalse(t.is_alive());self.assertEqual(seen,['stream_cancelled'])
    def test_cancel_racing_ready_read_rejects_result(self):
        r,w=self.pipe();os.write(w,b'x');stream=DeadlinePipe(r,direction='read',timeout=2);self.addCleanup(stream.close)
        entered=threading.Event();resume=threading.Event();seen=[];original=os.read
        def delayed(fd,size):
            entered.set();resume.wait(1);return original(fd,size)
        def run():
            try:stream.read(1);seen.append('unexpected_success')
            except DeadlineStreamError as exc:seen.append(str(exc))
        with patch('a1_docker_deadline_stream.os.read',side_effect=delayed):
            t=threading.Thread(target=run);t.start();self.assertTrue(entered.wait(1));stream.cancel();resume.set();t.join(1)
        self.assertFalse(t.is_alive());self.assertEqual(seen,['stream_cancelled'])
    def test_timed_out_child_is_explicitly_terminated_and_reaped(self):
        child=subprocess.Popen([sys.executable,'-c','import time; time.sleep(30)'],stdout=subprocess.PIPE,stdin=subprocess.DEVNULL,stderr=subprocess.DEVNULL,bufsize=0)
        stream=DeadlinePipe(child.stdout.fileno(),direction='read',timeout=.1)
        try:
            with self.assertRaisesRegex(DeadlineStreamError,'stream_timeout'):stream.read(1)
        finally:
            stream.close();child.terminate();child.wait(timeout=2);child.stdout.close()
        self.assertIsNotNone(child.poll())
    def test_eof_deadline_closes_received_memfd(self):
        data=b'x';digest=hashlib.sha256(data).hexdigest();fd=seal_approved_chunks([data],expected_size=1,expected_sha256=digest,max_bytes=1)
        self.addCleanup(os.close,fd);snap=SealedSnapshot({'f_a':fd});manifest={'requestDigest':'a'*64,'inputs':[{'alias':'f_a','size':1,'sha256':digest}]}
        out=io.BytesIO();send_sealed(out,snap,manifest);r,w=self.pipe();os.write(w,out.getvalue())
        stream=DeadlinePipe(r,direction='read',timeout=.1);self.addCleanup(stream.close);created=[];orig=os.memfd_create
        def capture(*args,**kwargs):
            fd=orig(*args,**kwargs);created.append(fd);return fd
        with patch('a1_docker_sealed.os.memfd_create',side_effect=capture):
            with self.assertRaisesRegex(DeadlineStreamError,'stream_timeout'):receive_sealed_descriptors(stream,manifest)
        self.assertEqual(len(created),1)
        with self.assertRaises(OSError):os.fstat(created[0])
    def test_cancel_while_waiting_for_eof_closes_received_memfd(self):
        data=b'x';digest=hashlib.sha256(data).hexdigest();fd=seal_approved_chunks([data],expected_size=1,expected_sha256=digest,max_bytes=1)
        self.addCleanup(os.close,fd);out=io.BytesIO();manifest={'requestDigest':'a'*64,'inputs':[{'alias':'f_a','size':1,'sha256':digest}]};send_sealed(out,SealedSnapshot({'f_a':fd}),manifest)
        r,w=self.pipe();os.write(w,out.getvalue());stream=DeadlinePipe(r,direction='read',timeout=5);self.addCleanup(stream.close)
        created=[];eof_entered=threading.Event();orig_create=os.memfd_create;orig_read=stream.read;seen=[];reads=[]
        def capture(*args,**kwargs):
            result=orig_create(*args,**kwargs);created.append(result);return result
        def observed_read(size):
            reads.append(size)
            if len(reads)==3: eof_entered.set()
            return orig_read(size)
        def run():
            try:receive_sealed_descriptors(stream,manifest);seen.append('unexpected_success')
            except DeadlineStreamError as exc:seen.append(str(exc))
        with patch('a1_docker_sealed.os.memfd_create',side_effect=capture),patch.object(stream,'read',side_effect=observed_read):
            t=threading.Thread(target=run);t.start();self.assertTrue(eof_entered.wait(1));stream.cancel();t.join(2)
        self.assertFalse(t.is_alive());self.assertEqual(seen,['stream_cancelled']);self.assertEqual(len(created),1)
        with self.assertRaises(OSError):os.fstat(created[0])
    def test_eof_when_sender_closes(self):
        r,w=self.pipe();stream=DeadlinePipe(r,direction='read',timeout=1);self.addCleanup(stream.close)
        os.write(w,b'x');self.assertEqual(stream.read(1),b'x');os.close(w);self.addCleanup(lambda:None)
        self.assertEqual(stream.read(1),b'')
