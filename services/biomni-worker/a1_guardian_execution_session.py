"""Low-privilege A1 callback proxy. No Node/provider/Docker imports or capability."""
import base64
import json
import os
import select
import stat
import struct
import threading
import time
import uuid
from a1_guardian_ipc import call


class GuardianSessionError(Exception):
    def __init__(self,code):super().__init__(code);self.code=code


class GuardianExecutionSession:
    def __init__(self,descriptor,*,run_id,revision,request_digest):
        if (os.name!='posix' or type(descriptor) is not dict or set(descriptor)!={'socketPath','serverUid','capability'}
                or type(descriptor['serverUid']) is not int or descriptor['serverUid'] in (0,os.geteuid())
                or type(descriptor['capability']) is not str or len(descriptor['capability'])!=64
                or any(c not in '0123456789abcdef' for c in descriptor['capability'])
                or type(descriptor['socketPath']) is not str or not os.path.isabs(descriptor['socketPath'])
                or type(run_id) is not str or type(revision) is not int or revision<1
                or type(request_digest) is not str or len(request_digest)!=64):
            raise GuardianSessionError('guardian_session_config_invalid')
        self._descriptor=dict(descriptor);self._locator={'runId':run_id,'revision':revision,'requestDigest':request_digest}
        self._lock=threading.Lock();self._unknown=False

    @classmethod
    def from_private_fd(cls,fd,**binding):
        if os.name!='posix' or type(fd) is not int or fd<3 or not stat.S_ISFIFO(os.fstat(fd).st_mode):
            raise GuardianSessionError('guardian_private_capability_required')
        deadline=time.monotonic()+2
        def exact(count):
            data=b''
            while len(data)<count:
                left=deadline-time.monotonic()
                if left<=0 or not select.select([fd],[],[],left)[0]:raise GuardianSessionError('guardian_private_capability_timeout')
                part=os.read(fd,count-len(data))
                if not part:raise GuardianSessionError('guardian_private_capability_invalid')
                data+=part
            return data
        try:
            size=struct.unpack('!I',exact(4))[0]
            if not 0<size<=4096:raise GuardianSessionError('guardian_private_capability_invalid')
            def pairs(items):
                result={}
                for key,value in items:
                    if key in result:raise GuardianSessionError('guardian_private_capability_invalid')
                    result[key]=value
                return result
            descriptor=json.loads(exact(size),object_pairs_hook=pairs)
            return cls(descriptor,**binding)
        finally:os.close(fd)

    def execute(self,language,source,timeout_seconds):
        if (language not in ('python','bash','r') or type(source) is not str or type(timeout_seconds) is not int
                or not 1<=timeout_seconds<=3600):raise GuardianSessionError('guardian_exec_request_invalid')
        try:raw=source.encode('utf-8','strict')
        except UnicodeError:raise GuardianSessionError('guardian_exec_request_invalid') from None
        if not 1<=len(raw)<=32768:raise GuardianSessionError('guardian_exec_request_invalid')
        if not self._lock.acquire(blocking=False):raise GuardianSessionError('guardian_exec_busy')
        try:
            if self._unknown:raise GuardianSessionError('guardian_session_unknown')
            d=self._descriptor
            params={**self._locator,'capability':d['capability'],'language':language,
                    'sourceBase64':base64.b64encode(raw).decode('ascii'),'maxRuntimeMs':timeout_seconds*1000}
            response=call(d['socketPath'],{'id':uuid.uuid4().hex,'method':'execute','params':params},
                          time.monotonic()+timeout_seconds+3,server_uid=d['serverUid'])
            result=response.get('result')
            if (response.get('ok') is not True or type(result) is not dict
                    or set(result)!={'status','text','callCount','frameOk'} or result['status']!='completed'
                    or type(result['text']) is not str or type(result['callCount']) is not int or type(result['frameOk']) is not bool):
                raise GuardianSessionError('guardian_exec_outcome_unknown')
            return result
        except BaseException:
            self._unknown=True;raise
        finally:self._lock.release()

    def export_artifacts(self,*args):raise GuardianSessionError('guardian_output_custody_unavailable')
    def close(self):
        self._unknown=True
        raise GuardianSessionError('guardian_cleanup_unverified')
