import hashlib, io, os, sys, tempfile, unittest
from unittest.mock import patch
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
from a1_docker_sealed import seal_approved_chunks, SealedInputError
from a1_docker_input_bridge import SealedSnapshot
from a1_docker_input_stream import send_sealed, receive_sealed, receive_sealed_descriptors, InputStreamError

@unittest.skipUnless(sys.platform=='linux' and hasattr(os,'memfd_create'),'Linux memfd required')
class StreamTests(unittest.TestCase):
    def setUp(self):
        self.data=b'fixture '+bytes(range(256))*400
        digest=hashlib.sha256(self.data).hexdigest()
        self.manifest={'requestDigest':'a'*64,'inputs':[{'alias':'f_file1','size':len(self.data),'sha256':digest}]}
        fd=seal_approved_chunks([self.data],expected_size=len(self.data),expected_sha256=digest,max_bytes=256*1024*1024)
        self.snap=SealedSnapshot({'f_file1':fd});self.addCleanup(self.snap.close)
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.dirfd=os.open(self.tmp.name,os.O_RDONLY|os.O_DIRECTORY);self.addCleanup(os.close,self.dirfd)
    def encode(self):
        out=io.BytesIO();send_sealed(out,self.snap,self.manifest);return out.getvalue()
    def test_round_trip_and_readonly(self):
        receive_sealed(io.BytesIO(self.encode()),self.dirfd,self.manifest)
        path=Path(self.tmp.name)/'f_file1';self.assertEqual(path.read_bytes(),self.data);self.assertEqual(path.stat().st_mode&0o777,0o400)
    def test_wrong_request_binding_fails_before_creating_file(self):
        bad={**self.manifest,'requestDigest':'b'*64}
        with self.assertRaisesRegex(InputStreamError,'stream_binding_invalid'):receive_sealed(io.BytesIO(self.encode()),self.dirfd,bad)
        self.assertEqual(os.listdir(self.dirfd),[])
    def test_truncated_and_tampered_data_fail_closed(self):
        raw=self.encode()
        with self.assertRaisesRegex(InputStreamError,'stream_truncated'):receive_sealed(io.BytesIO(raw[:-1]),self.dirfd,self.manifest)
        os.unlink('f_file1',dir_fd=self.dirfd)
        with self.assertRaisesRegex(InputStreamError,'stream_digest_mismatch'):receive_sealed(io.BytesIO(raw[:-1]+bytes([raw[-1]^1])),self.dirfd,self.manifest)
    def test_reject_extra_or_unsealed_descriptors(self):
        other=os.open('/dev/null',os.O_RDONLY);self.addCleanup(os.close,other)
        with self.assertRaises(InputStreamError):send_sealed(io.BytesIO(),SealedSnapshot({'f_file1':other}),self.manifest)
        with self.assertRaises(InputStreamError):send_sealed(io.BytesIO(),self.snap,{**self.manifest,'inputs':[]})
    def test_wrong_digest_is_rejected_before_any_transmission(self):
        bad={**self.manifest,'inputs':[{**self.manifest['inputs'][0],'sha256':'b'*64}]}; out=io.BytesIO()
        with self.assertRaisesRegex(InputStreamError,'sealed_digest_mismatch'):send_sealed(out,self.snap,bad)
        self.assertEqual(out.getvalue(),b'')
    def test_fragmented_io_and_unread_suffix(self):
        class Writer(io.BytesIO):
            def write(self, data): return super().write(bytes(data[:13]))
        class Reader(io.BytesIO):
            def read(self, size=-1): return super().read(min(size,17))
        out=Writer();send_sealed(out,self.snap,self.manifest); source=Reader(out.getvalue()+b'extra')
        receive_sealed(source,self.dirfd,self.manifest)
        self.assertEqual((Path(self.tmp.name)/'f_file1').read_bytes(),self.data)
        self.assertEqual(source.read(5),b'extra')
    def test_zero_write_is_rejected(self):
        class Writer:
            def write(self,_): return 0
        with self.assertRaisesRegex(InputStreamError,'stream_write_failed'):send_sealed(Writer(),self.snap,self.manifest)
    def test_container_side_memfd_is_sealed_after_transfer(self):
        result=receive_sealed_descriptors(io.BytesIO(self.encode()),self.manifest)
        fd=result['f_file1'];self.addCleanup(os.close,fd)
        self.assertEqual(os.read(fd,len(self.data)),self.data)
        with self.assertRaises(OSError): os.write(fd,b'x')
        with self.assertRaises(OSError): os.ftruncate(fd,0)
    def test_truncated_memfd_stream_does_not_return_descriptors(self):
        with self.assertRaisesRegex(SealedInputError,'sealed_input_unavailable'): receive_sealed_descriptors(io.BytesIO(self.encode()[:-1]),self.manifest)
    def test_truncated_second_input_closes_all_receiver_memfds(self):
        second=b'second fixture'; digest=hashlib.sha256(second).hexdigest()
        fd2=seal_approved_chunks([second],expected_size=len(second),expected_sha256=digest,max_bytes=1024)
        self.addCleanup(os.close,fd2)
        manifest={**self.manifest,'inputs':self.manifest['inputs']+[{'alias':'f_second','size':len(second),'sha256':digest}]}
        source=SealedSnapshot({'f_file1':self.snap.descriptors['f_file1'],'f_second':fd2});out=io.BytesIO();send_sealed(out,source,manifest)
        created=[]; original=os.memfd_create
        def capture(*args,**kwargs):
            fd=original(*args,**kwargs);created.append(fd);return fd
        with patch('a1_docker_sealed.os.memfd_create',side_effect=capture):
            with self.assertRaisesRegex(SealedInputError,'sealed_input_unavailable'):
                receive_sealed_descriptors(io.BytesIO(out.getvalue()[:-1]),manifest)
        self.assertEqual(len(created),2)
        for fd in created:
            with self.assertRaises(OSError): os.fstat(fd)
    def test_memfd_receiver_requires_eof_and_closes_on_suffix(self):
        created=[];original=os.memfd_create
        def capture(*args,**kwargs):
            fd=original(*args,**kwargs);created.append(fd);return fd
        with patch('a1_docker_sealed.os.memfd_create',side_effect=capture):
            with self.assertRaisesRegex(InputStreamError,'stream_trailing_data'):
                receive_sealed_descriptors(io.BytesIO(self.encode()+b'extra'),self.manifest)
        self.assertEqual(len(created),1)
        with self.assertRaises(OSError): os.fstat(created[0])
    def test_no_host_paths_accepted(self):
        bad={**self.manifest,'inputs':[{**self.manifest['inputs'][0],'alias':'../../secret'}]}
        with self.assertRaisesRegex(InputStreamError,'manifest_invalid'):send_sealed(io.BytesIO(),self.snap,bad)

if __name__=='__main__':unittest.main()
