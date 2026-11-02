import hashlib,os,pathlib,sys,time,unittest
from unittest.mock import patch
ROOT=pathlib.Path(__file__).resolve().parents[2]
WORKER=ROOT/'services'/'biomni-worker'
sys.path.insert(0,str(WORKER))
from a1_guardian_provider_sender import OneShotSender,ProviderChildProxy

class SenderTests(unittest.TestCase):
    def test_expired_permit_no_dns_and_no_second_arm(self):
        sender=OneShotSender();raw=b'{}';now=time.monotonic()
        with patch('socket.getaddrinfo',side_effect=AssertionError('network forbidden')) as dns:
            with self.assertRaises(RuntimeError):sender.send(raw,body_sha256=hashlib.sha256(raw).hexdigest(),api_key='test-key',admitted_at=now-2,deadline=now-1)
            with self.assertRaises(RuntimeError):sender.send(raw,body_sha256=hashlib.sha256(raw).hexdigest(),api_key='test-key',admitted_at=now,deadline=now+2)
            dns.assert_not_called()
    def test_no_retry_after_dns_failure(self):
        sender=OneShotSender();raw=b'{}';now=time.monotonic()
        with patch('socket.getaddrinfo',side_effect=OSError('fixture DNS failure')) as dns:
            with self.assertRaises(OSError):sender.send(raw,body_sha256=hashlib.sha256(raw).hexdigest(),api_key='test-key',admitted_at=now,deadline=now+2)
            with self.assertRaises(RuntimeError):sender.send(raw,body_sha256=hashlib.sha256(raw).hexdigest(),api_key='test-key',admitted_at=now,deadline=now+2)
            self.assertEqual(dns.call_count,1)
    @unittest.skipUnless(os.name=='posix' and os.geteuid()==0,'requires actual root to distinct UID exec; no privilege spoof')
    def test_child_uid_fd_isolation_and_deny_ack(self):
        proxy=ProviderChildProxy(child_uid=65534,child_gid=65534,api_key='test-key',profile_digest='a'*64)
        self.addCleanup(proxy.close)
        secret_fd=os.open(__file__,os.O_RDONLY);self.addCleanup(os.close,secret_fd);os.set_inheritable(secret_fd,True)
        proxy._spawn();pid=proxy._process.pid
        status=pathlib.Path(f'/proc/{pid}/status').read_text()
        self.assertIn('Uid:\t65534\t65534\t65534\t65534',status)
        # Actual child gets only stdio plus two explicitly passed channel sockets.
        fdnames=[item.name for item in pathlib.Path(f'/proc/{pid}/fd').iterdir()]
        self.assertEqual(len(fdnames),5)
        self.assertEqual(proxy.deny()['state'],'deny_ack')

if __name__=='__main__':unittest.main()
