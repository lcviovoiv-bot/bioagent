"""Linux-only real spawn/UDS fixture; uses only a private temporary fake daemon.
Run: python3 -m unittest discover -s tests -p test_a1_docker_wire_linux.py -v
Never points at /var/run/docker.sock or reads cloud/provider credentials.
"""
import multiprocessing as mp
import os
from pathlib import Path
import queue
import socket
import sys
import tempfile
import threading
import time
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
from a1_docker_wire_transport import DockerWireClient,WireSocket,HijackFrames,WireError
from a1_guardian_restricted_engine import SenderLease,holder_binding
from test_a1_docker_wire_gate import projection


def fake_daemon(path,mode,ready,release,events):
    listener=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM)
    try:
        listener.bind(path);os.chmod(path,0o600);listener.listen(1);ready.set()
        conn,_=listener.accept()
        with conn:
            if mode=='buffer':
                first=conn.recv(1024);events.put(('first',len(first)))
                release.wait(5);return
            data=b''
            while b'\r\n\r\n' not in data:
                part=conn.recv(4096)
                if not part:return
                data+=part
            events.put(('request',data.split(b'\r\n',1)[0]))
            if mode=='lost_create':return
            head=b'HTTP/1.1 101 UPGRADED\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n'
            ready_frame=b'{"type":"ready"}\n'
            payload=(b'\x01\0\0\0'+len(ready_frame).to_bytes(4,'big')+ready_frame if mode=='preread'
                     else b'\x01\0\0\0'+(20).to_bytes(4,'big')+b'bad')
            conn.sendall(head+payload)  # fixture daemon output, not a business write path
    finally:listener.close()



def containment_daemon(path,projection,config,ready,release,events):
    import hashlib,json
    from a1_guardian_effect_fence import digest
    cid='c'*64;name='bioagent-a1-'+hashlib.sha256(projection['dispatchId'].encode()).hexdigest()[:32]
    labels={'a1.owner':config['owner_id'],'a1.storage':projection['storageGeneration'],'a1.guardian':projection['guardianGeneration'],
            'a1.dispatch':projection['dispatchId'],'a1.binding':digest(holder_binding(projection))}
    obj={'Id':cid,'Name':'/'+name,'Image':'sha256:'+'2'*64,'State':{'Running':True},'Mounts':[],
         'Config':{'Image':projection['executionCaps']['image'],'Labels':labels,'Entrypoint':['/opt/bioagent/bin/a1-payload'],
                   'Cmd':[],'User':'65534:65534','Env':[],'OpenStdin':True,'Tty':False},
         'HostConfig':{'IpcMode':'private','NetworkMode':'none','ReadonlyRootfs':True,'Privileged':False,
            'Tmpfs':{'/work':'rw,nosuid,nodev,noexec,size=16m,mode=0700,uid=65534,gid=65534'},'CapDrop':['ALL'],
            'LogConfig':{'Type':'local','Config':{'max-size':'32k','max-file':'1','compress':'false'}},'SecurityOpt':['no-new-privileges'],
            'Memory':128*1048576,'MemorySwap':128*1048576,'NanoCpus':500000000,'PidsLimit':32}}
    created=False
    listener=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM)
    try:
        listener.bind(path);os.chmod(path,0o600);listener.listen(8);listener.settimeout(.2);ready.set()
        while not release.is_set():
            try:conn,_=listener.accept()
            except socket.timeout:continue
            with conn:
                conn.settimeout(2);raw=b''
                while b'\r\n\r\n' not in raw:
                    part=conn.recv(4096)
                    if not part:break
                    raw+=part
                    if len(raw)>16384:raise RuntimeError('fixture_header_limit')
                if b'\r\n\r\n' not in raw:continue
                header,body=raw.split(b'\r\n\r\n',1);line=header.split(b'\r\n')[0]
                method,target,_=line.decode().split(' ');events.put((method,target))
                length=next((int(x.split(b':',1)[1]) for x in header.split(b'\r\n')[1:] if x.lower().startswith(b'content-length:')),0)
                while len(body)<length:
                    part=conn.recv(length-len(body))
                    if not part:break
                    body+=part
                status=200;payload={}
                if target=='/v1.48/info':payload={'ID':'daemon','OSType':'linux','CgroupVersion':'2','MemoryLimit':True,'SwapLimit':True,'CpuCfsQuota':True,'PidsLimit':True}
                elif target.startswith('/v1.48/images/'):
                    payload={'Id':'sha256:'+'2'*64,'RepoDigests':[projection['executionCaps']['image']],'Config':{'Env':[]}}
                elif method=='POST' and target.startswith('/v1.48/containers/create?name='):
                    created=True;continue  # request accepted, response deliberately lost
                elif method=='GET' and target in ('/v1.48/containers/'+name+'/json','/v1.48/containers/'+cid+'/json'):
                    if created:payload=obj
                    else:status=404
                elif method=='POST' and target=='/v1.48/containers/'+cid+'/stop?t=1':obj['State']['Running']=False;status=204
                elif method=='DELETE' and target=='/v1.48/containers/'+cid+'?force=0&v=0':created=False;status=204
                else:status=403
                data=b'' if status==204 else json.dumps(payload,separators=(',',':')).encode()
                conn.sendall(('HTTP/1.1 %d Fixture\r\nContent-Length: %d\r\n\r\n'%(status,len(data))).encode()+data)
    finally:listener.close()


def helper_fixture_entry(control,config,projection,path):
    import a1_guardian_restricted_engine as module
    # Account/DAC deployment acceptance is explicitly excluded from this
    # private fake-daemon experiment. Actual UDS peer and fence checks remain.
    module.validate_daemon_role_isolation=lambda config:None
    module._containment_main(control,config,projection,path)


def lost_create_child(config,projection,result):
    lease=SenderLease(projection,time.monotonic()+10,time.monotonic()+20)
    permit=lease.admit({'operationId':'1'*64,'phase':'docker_create'},time.monotonic()+1.8,holder_binding(projection))
    import hashlib
    name='bioagent-a1-'+hashlib.sha256(projection['dispatchId'].encode()).hexdigest()[:32]
    try:DockerWireClient(config).create(name,{'Image':projection['executionCaps']['image']},lambda write:lease.write(permit.deadline,write,permit=permit),permit.deadline)
    except WireError:result.put('unknown')
    else:result.put('unexpected_success')

@unittest.skipUnless(sys.platform=='linux','real AF_UNIX/SO_PEERCRED fixture runs on Linux only')
class LinuxWireTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='a1-fake-uds-');self.path=str(Path(self.temp.name)/'fake.sock')
        self.ctx=mp.get_context('spawn');self.release=self.ctx.Event();self.events=self.ctx.Queue();self.process=None
    def tearDown(self):
        self.release.set()
        if self.process is not None:
            self.process.join(3)
            if self.process.is_alive():self.process.terminate();self.process.join(2)
        self.events.close();self.events.join_thread();self.temp.cleanup()
    def server(self,mode):
        ready=self.ctx.Event();self.process=self.ctx.Process(target=fake_daemon,args=(self.path,mode,ready,self.release,self.events))
        self.process.start();self.assertTrue(ready.wait(3))
        self.config={'docker_socket':self.path,'daemon_socket_uid':os.getuid()}
    def lease(self):return SenderLease(projection(),time.monotonic()+10,time.monotonic()+20)
    def gate(self,lease):
        permit=lease.admit({'operationId':'1'*64,'phase':'docker_start'},time.monotonic()+1.8,holder_binding(projection()))
        return lambda write:lease.write(permit.deadline,write,permit=permit),permit.deadline

    def test_spawn_full_socket_then_deny_has_no_later_send(self):
        self.server('buffer');lease=self.lease();gate,end=self.gate(lease)
        info=os.lstat(self.path);stream=WireSocket(self.path,os.getuid(),gate,end,(info.st_dev,info.st_ino))
        stream._socket.setsockopt(socket.SOL_SOCKET,socket.SO_SNDBUF,4096)
        actual=stream._socket;sends=[];errors=[]
        class RecordingSocket:
            def __getattr__(self,key):return getattr(actual,key)
            def send(self,data,flags=0):
                count=actual.send(data,flags);sends.append((time.monotonic(),count));return count
        stream._socket=RecordingSocket()
        def write():
            try:stream.write(b'x'*1048576,end)
            except BaseException as exc:errors.append(exc)
        worker=threading.Thread(target=write);worker.start()
        self.assertEqual(self.events.get(timeout=2)[0],'first')
        began=time.monotonic();ack=lease.command({**lease.identity,'action':'deny','sequence':1,'deadline':None})
        acknowledged=time.monotonic();worker.join(2)
        try:
            self.assertTrue(ack['deny']);self.assertFalse(worker.is_alive());self.assertTrue(errors)
            self.assertTrue(all(at<=acknowledged for at,_ in sends));self.assertLess(acknowledged-began,.5)
            print('FAKE_UDS_DENY',{'latencyMs':round((acknowledged-began)*1000,3),'partialSends':len(sends),'bytesEnteredKernel':sum(n for _,n in sends)},flush=True)
        finally:stream.close()

    def test_spawn_hijack_header_and_mux_in_single_daemon_write(self):
        self.server('preread');lease=self.lease();gate,end=self.gate(lease)
        stream=DockerWireClient(self.config).attach('c'*64,gate,end)
        try:self.assertEqual(HijackFrames(stream,gate).recv(1),b'{"type":"ready"}\n')
        finally:stream.close()
        self.assertIn(b'/v1.48/containers/',self.events.get(timeout=2)[1])

    def test_spawn_truncated_mux_is_unknown(self):
        self.server('truncate');lease=self.lease();gate,end=self.gate(lease)
        stream=DockerWireClient(self.config).attach('c'*64,gate,end)
        try:
            with self.assertRaises(WireError):HijackFrames(stream,gate).recv(1)
        finally:stream.close()

    def test_spawn_lost_create_response_never_retries(self):
        self.server('lost_create');lease=self.lease();gate,end=self.gate(lease)
        with self.assertRaises(WireError):DockerWireClient(self.config).create('bioagent-a1-'+'a'*32,{'Image':'fixed'},gate,end)
        self.assertTrue(self.events.get(timeout=2)[1].startswith(b'POST /v1.48/containers/create?name='))
        self.process.join(2);self.assertFalse(self.process.is_alive())
        with self.assertRaises(queue.Empty):self.events.get(timeout=.1)


    @unittest.skipIf(hasattr(os,'geteuid') and os.geteuid()==0,'guardian helper requires a nonroot Linux fixture user')
    def test_spawn_helper_recovers_lost_create_after_business_child_exit(self):
        self._helper_case(kill_helper=False)

    @unittest.skipIf(hasattr(os,'geteuid') and os.geteuid()==0,'guardian helper requires a nonroot Linux fixture user')
    def test_spawn_helper_and_business_exit_leave_durable_pending(self):
        self._helper_case(kill_helper=True)

    def _helper_case(self,kill_helper):
        import sqlite3
        from contextlib import closing
        from a1_guardian_effect_fence import EffectFence
        from a1_guardian_restricted_engine import _recv
        from test_a1_wire_containment import setup_projection,request
        p=setup_projection();cfg={'docker_socket':self.path,'daemon_socket_uid':os.getuid(),'daemon_id':'daemon','owner_id':'b'*64}
        dbpath=str(Path(self.temp.name)/'fence.db');os.close(os.open(dbpath,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600))
        fence=EffectFence(dbpath,p['guardianGeneration'],p['storageGeneration']);fence.install(p)
        command=request(p,cfg)['command'];local={'operationId':command['operationId'],'semanticSlot':'container:0','phase':'create',
            'phasePayloadDigest':command['payloadDigest'],'guardianGeneration':p['guardianGeneration'],'storageGeneration':p['storageGeneration'],
            'containerId':None,'daemonId':'daemon'}
        fence.begin_send(local,{**p,**local},time.monotonic()+1)
        ready=self.ctx.Event();self.process=self.ctx.Process(target=containment_daemon,args=(self.path,p,cfg,ready,self.release,self.events))
        self.process.start();self.assertTrue(ready.wait(3))
        parent,child=socket.socketpair();parent.settimeout(3)
        helper=self.ctx.Process(target=helper_fixture_entry,args=(child,cfg,p,dbpath))
        result=self.ctx.Queue();business=self.ctx.Process(target=lost_create_child,args=(cfg,p,result))
        try:
            helper.start();child.close();self.assertEqual(_recv(parent),{'containmentReady':True})
            business.start();self.assertEqual(result.get(timeout=4),'unknown');business.join(2);self.assertFalse(business.is_alive())
            if kill_helper:helper.terminate();helper.join(2)
            parent.close();helper.join(8)
            self.assertFalse(helper.is_alive())
            with closing(sqlite3.connect(dbpath)) as db:
                records=db.execute('SELECT status,cid FROM wire_containment ORDER BY sequence').fetchall()
                state=db.execute("SELECT state FROM effect_commands WHERE phase='create'").fetchone()[0]
            self.assertEqual(state,'sending')  # no fabricated success/rollback/refund
            if kill_helper:
                self.assertTrue(records[-1][0].startswith('containment_pending'))
                self.assertFalse(any(row[0]=='remove_ack_cleanup_unknown' for row in records))
            else:self.assertEqual(records[-1],('remove_ack_cleanup_unknown','c'*64))
            print('FAKE_UDS_CONTAINMENT',{'killedHelper':kill_helper,'records':records,'effectState':state},flush=True)
        finally:
            parent.close();child.close()
            for proc in (business,helper):
                if proc.pid is not None:
                    if proc.is_alive():proc.terminate()
                    proc.join(2)
            result.close();result.join_thread()

if __name__=='__main__':unittest.main()
