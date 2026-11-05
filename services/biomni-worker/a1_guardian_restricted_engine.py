"""Trusted Linux Docker sender using a fixed UDS HTTP/hijack wire gate.

Every business partial send is lease/operation gated. Unknown in-flight effects
remain unknown; separate preauthorized containment is not refund/cleanup proof.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import multiprocessing
import socket
import struct
import threading
import time
import select
import math
from a1_guardian_effect_fence import validate_exec_payload,digest

from a1_docker_policy import ResourceEnvelope
from a1_docker_wire_transport import DockerWireClient,HijackFrames
from contextlib import contextmanager
from dataclasses import dataclass

BINDING_KEYS=('runId','revision','revisionId','executionId','instance','startNonce','epoch','dispatchId','requestDigest','guardianGeneration','storageGeneration')

def holder_binding(projection):
    return {key:projection[key] for key in BINDING_KEYS}

def exact_values(value,expected):
    return type(value) is dict and set(value)==set(expected) and all(type(value[k]) is type(v) and value[k]==v for k,v in expected.items())

@dataclass(frozen=True)
class WritePermit:
    operation: str
    phase: str
    binding: tuple
    deadline: float



def validate_daemon_role_isolation(config):
    """Reject operator roles with DAC access; not a proof against other endpoints/ACLs."""
    import pwd
    roles=config.get('daemon_forbidden_uids')
    if (type(roles) is not list or not 2<=len(roles)<=3
            or any(type(uid) is not int or uid<=0 or uid==os.geteuid() for uid in roles)
            or len(set(roles))!=len(roles) or config.get('worker_uid') not in roles):
        raise PermissionError('restricted_engine_roles_invalid')
    endpoint=config['docker_socket']
    info=os.lstat(endpoint)
    if (not os.path.isabs(endpoint) or not stat.S_ISSOCK(info.st_mode)
            or info.st_uid!=config['daemon_socket_uid'] or info.st_mode&0o007):
        raise PermissionError('restricted_engine_socket_invalid')
    for uid in roles:
        if uid==info.st_uid:raise PermissionError('restricted_engine_role_socket_access')
        try:
            account=pwd.getpwuid(uid)
            groups=os.getgrouplist(account.pw_name,account.pw_gid)
        except (KeyError,OSError):
            raise PermissionError('restricted_engine_role_unknown') from None
        if info.st_mode&0o060 and info.st_gid in groups:
            raise PermissionError('restricted_engine_role_socket_access')
    return info


class RestrictedDockerEngine:
    def __init__(self, config, projection, effect_request, lease):
        if os.name != 'posix' or os.geteuid() == 0:
            raise PermissionError('restricted_engine_linux_nonroot_required')
        self.config = dict(config)
        self.projection = dict(projection)
        self.image = projection['executionCaps']['image']
        if self.image not in config['approved_images'] or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._:/-]{0,240}@sha256:[0-9a-f]{64}', self.image):
            raise PermissionError('restricted_engine_image_denied')
        self.resources = ResourceEnvelope(**projection['executionCaps']['resources'])
        self.resources.validate()
        endpoint=os.path.realpath(config['docker_socket'])
        # Resolve /var/run -> /run before the socket-directory chain check: the
        # literal parent of /var/run/docker.sock is a symlink, not a directory.
        validate_daemon_role_isolation({**config,'docker_socket':endpoint})
        for parent in Path(endpoint).parents:
            info=parent.lstat()
            if not stat.S_ISDIR(info.st_mode) or info.st_uid not in (0,os.geteuid(),config['daemon_socket_uid']) or info.st_mode&0o022:
                raise PermissionError('restricted_engine_socket_directory_invalid')
        self._lease=lease;self._permit=None
        self._wire=DockerWireClient(config)
        self.daemon_id = self._daemon()
        if self.daemon_id != config['daemon_id']:
            raise PermissionError('restricted_engine_daemon_mismatch')
        image = self._inspect_image()
        if self.image not in (image.get('RepoDigests') or []) or image['Config'].get('Volumes'):
            raise PermissionError('restricted_engine_image_mismatch')
        self._image_id = image['Id']
        # Image metadata is allowlisted by digest; no host environment is inherited.
        self._image_env = image['Config'].get('Env') or []
        self.name = 'bioagent-a1-' + hashlib.sha256(projection['dispatchId'].encode()).hexdigest()[:32]
        self.labels = {'a1.owner':config['owner_id'], 'a1.storage':projection['storageGeneration'],
                       'a1.guardian':projection['guardianGeneration'],'a1.dispatch':projection['dispatchId'],
                       'a1.binding':digest(holder_binding(projection))}
        if not re.fullmatch('[0-9a-f]{64}',config['owner_id']):
            raise PermissionError('restricted_engine_owner_invalid')
        self._attach=None; self._frames=None; self._frame_gate=None
        self._snapshot,self._input_manifest=self._seal_inputs(effect_request)

    def _seal_inputs(self, request):
        from scientific_data import ScientificDataStore
        from a1_docker_input_bridge import seal_vault_snapshot
        manifest=json.loads(self.projection['manifestJson'])
        root=Path(self.config['scientific_data_root'])
        if not root.is_absolute() or not all((root/name).is_dir() for name in ('approved-inputs','approved-artifacts')):
            raise PermissionError('guardian_vault_unavailable')
        store=ScientificDataStore(root)
        def authorize(context):
            projected=[{k:item[k] for k in ('fileId','sizeBytes','sha256')} for item in context['inputs']]
            if (context['ownerId']!=self.projection['userId'] or context['projectId']!=self.projection['projectId']
                    or projected!=manifest['inputs']):
                raise PermissionError('guardian_input_binding_mismatch')
        # A dispatch with no approved input files carries no staged snapshot;
        # treat that as the empty snapshot rather than failing the effect.
        staged=request.get('stagedInputs') or {'runId':manifest['runId'],'revision':manifest['revision'],
            'inputHash':manifest['inputHash'],'ownerId':self.projection['userId'],
            'projectId':self.projection['projectId'],'inputs':[]}
        receipts=request.get('inputReceipts') or []
        snapshot=seal_vault_snapshot(store=store,snapshot=staged,receipts=receipts,
            run_id=manifest['runId'],revision=manifest['revision'],input_hash=manifest['inputHash'],
            file_ids=[item['fileId'] for item in manifest['inputs']],authorize=authorize)
        inputs={'requestDigest':self.projection['requestDigest'],'inputs':[
            {'alias':'f_'+item['fileId'],'size':item['sizeBytes'],'sha256':item['sha256']} for item in manifest['inputs']]}
        return snapshot,inputs

    def _read_context(self):
        deadline=min(time.monotonic()+2,self._lease.deadline,self._lease.wall)
        if self._permit is not None:deadline=min(deadline,self._permit.deadline)
        return (lambda write:self._lease.write(deadline,write)),deadline

    def _inspect_image(self):
        gate,end=self._read_context()
        return self._wire.image(self.image,gate,end)

    def _daemon(self):
        gate,end=self._read_context()
        info=self._wire.info(gate,end)
        if (info.get('OSType')!='linux' or info.get('CgroupVersion')!='2'
                or not all(info.get(x) is True for x in ('MemoryLimit','SwapLimit','CpuCfsQuota','PidsLimit'))):
            raise PermissionError('restricted_engine_isolation_unavailable')
        daemon=info.get('ID')
        if type(daemon) is not str or re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}',daemon) is None:
            raise PermissionError('restricted_engine_daemon_identity_invalid')
        return daemon

    def _business_write(self,write):
        permit=self._permit
        if permit is None:raise PermissionError('sender_phase_not_admitted')
        deadline=permit.deadline
        if self._frame_gate is not None:deadline=min(deadline,self._frame_gate[2])
        return self._lease.write(deadline,write,permit=permit)

    @contextmanager
    def admitted(self,command,send_deadline,binding):
        if not exact_values(binding,holder_binding(self.projection)):
            raise PermissionError('sender_holder_mismatch')
        permit=self._lease.admit(command,send_deadline,binding)
        self._permit=permit
        try:yield
        finally:self._permit=None

    def create(self):
        if self._daemon() != self.daemon_id:
            raise PermissionError('restricted_engine_daemon_changed')
        if self._permit is None:raise PermissionError('sender_phase_not_admitted')
        r=self.resources
        body={'Image':self.image,'Entrypoint':['/opt/bioagent/bin/a1-payload'],'Cmd':[],
              'User':'65534:65534','Env':self._image_env,'Labels':self.labels,
              'OpenStdin':True,'StdinOnce':False,'AttachStdin':True,'AttachStdout':True,'AttachStderr':True,
              'Tty':False,'Healthcheck':{'Test':['NONE']},
              'HostConfig':{'NetworkMode':'none','ReadonlyRootfs':True,'Privileged':False,
                  'CapDrop':['ALL'],'SecurityOpt':['no-new-privileges'],
                  'PidsLimit':r.pids,'Memory':r.payload_memory_mib*1048576,
                  'MemorySwap':r.payload_memory_mib*1048576,'NanoCpus':r.payload_cpu_millis*1000000,
                  'IpcMode':'private',
                  'LogConfig':{'Type':'local','Config':{'max-size':'32k','max-file':'1','compress':'false'}},
                  'Tmpfs':{'/work':f'rw,nosuid,nodev,noexec,size={r.scratch_mib}m,mode=0700,uid=65534,gid=65534'}}}
        cid=self._wire.create(self.name,body,self._business_write,self._permit.deadline)
        self.verify(cid, require_stopped=True)
        return {'containerId':cid,'daemonId':self.daemon_id}

    def verify(self, cid, *, require_stopped=False):
        if not re.fullmatch('[0-9a-f]{64}',cid) or self._daemon() != self.daemon_id:
            raise PermissionError('restricted_engine_identity_invalid')
        gate,end=self._read_context()
        obj=self._wire.inspect(cid,gate,end)
        if obj is None:raise PermissionError('restricted_engine_identity_unknown')
        h = obj['HostConfig']; c = obj['Config']; r = self.resources
        if (obj['Id'] != cid or obj['Name'] != '/'+self.name or obj['Image'] != self._image_id
                or c.get('Image') != self.image or any(c.get('Labels',{}).get(k)!=v for k,v in self.labels.items())
                or c.get('Entrypoint') != ['/opt/bioagent/bin/a1-payload'] or c.get('Cmd') not in (None,[])
                or c.get('User') != '65534:65534' or (c.get('Env') or []) != self._image_env
                or h.get('NetworkMode') != 'none' or h.get('ReadonlyRootfs') is not True
                or h.get('Privileged') is not False or h.get('Binds') or h.get('Devices')
                or any(m.get('Type')!='tmpfs' or m.get('Destination')!='/work' for m in obj.get('Mounts',[]))
                or h.get('Tmpfs')!={'/work':f'rw,nosuid,nodev,noexec,size={r.scratch_mib}m,mode=0700,uid=65534,gid=65534'}
                or c.get('OpenStdin') is not True or c.get('Tty') is not False
                or h.get('PidMode') not in ('',None) or h.get('IpcMode') not in ('private','')
                or h.get('CapAdd') or 'ALL' not in (h.get('CapDrop') or [])
                or h.get('LogConfig')!={'Type':'local','Config':{'max-size':'32k','max-file':'1','compress':'false'}}
                or not any(x in ('no-new-privileges','no-new-privileges:true') for x in h.get('SecurityOpt',[]))
                or h.get('Memory') != r.payload_memory_mib*1048576 or h.get('MemorySwap') != r.payload_memory_mib*1048576
                or h.get('NanoCpus') != r.payload_cpu_millis*1000000 or h.get('PidsLimit') != r.pids
                or (require_stopped and obj['State'].get('Running') is not False)):
            raise PermissionError('restricted_engine_policy_mismatch')
        return obj

    def start(self, cid):
        self.verify(cid,require_stopped=True)
        from a1_docker_input_stream import send_sealed
        from a1_docker_frames import A1FrameClient
        from a1_guardian_payload_bootstrap import MAGIC,MAX_MANIFEST
        if self._permit is None:raise PermissionError('sender_phase_not_admitted')
        end=self._permit.deadline
        # Attach before start; the same original permit covers HTTP and all
        # bootstrap bytes. No renewed/chunk-relative deadline is introduced.
        self._attach=self._wire.attach(cid,self._business_write,end)
        self._wire.start(cid,self._business_write,end)
        raw=json.dumps(self._input_manifest,separators=(',',':'),allow_nan=False).encode()
        if len(raw)>MAX_MANIFEST:raise ValueError('guardian_input_manifest_oversize')
        wire=self._attach
        class SealedWriter:
            def write(self,data):return wire.write(data,end)
        try:
            wire.write(MAGIC+struct.pack('!I',len(raw))+raw,end)
            send_sealed(SealedWriter(),self._snapshot,self._input_manifest)
        finally:self._snapshot.close()
        self._frames=A1FrameClient(HijackFrames(wire,self._business_write))
        self._frames.ready(max(.001,end-time.monotonic()))
        if time.monotonic()>=end or self.verify(cid)['State'].get('Running') is not True:
            raise PermissionError('guardian_started_observation_missing')
        return {'containerId':cid,'daemonId':self.daemon_id,'started':True,'payloadReady':True}

    def _guarded_frame_write(self,write):
        if self._frame_gate is None or getattr(self,'_permit',None) is None:
            raise PermissionError('sender_frame_not_admitted')
        return self._business_write(write)

    def execute(self,cid,payload,execution_deadline,*,lease,send_deadline):
        source=validate_exec_payload(payload)
        if self._frames is None: raise PermissionError('guardian_exec_not_started')
        # Only the supervised sender's admitted command dispatcher calls this.
        # Read-only identity checks precede the one original FrameClient send.
        obj=self.verify(cid)
        if obj['State'].get('Running') is not True: raise PermissionError('guardian_exec_not_running')
        remaining=execution_deadline-time.monotonic()
        if remaining<=0: raise PermissionError('guardian_exec_deadline')
        # The transport invokes this gate for EVERY nonblocking partial write,
        # after inspection, serialization and pipe readiness waits. Lock order:
        # transport state -> lease; deny releases lease before closing frames.
        self._frame_gate=(lease,send_deadline,execution_deadline)
        try:response=self._frames.execute(payload['language'],source,remaining)
        finally:self._frame_gate=None
        if type(response) is not dict: raise ValueError('guardian_exec_response_unknown')
        return {'containerId':cid,'daemonId':self.daemon_id,'frame':response,'responseDigest':digest(response)}

    def observe(self, cid):
        obj = self.verify(cid)
        state = obj['State']
        result = {'containerId':cid,'daemonId':self.daemon_id,'running':state['Running'],
                  'exitCode':state['ExitCode'],'oomKilled':state['OOMKilled'],'cleanup':'unknown'}
        return result

    def cleanup(self,cid):
        # Cleanup belongs to the independent, preauthorized supervisor only.
        raise PermissionError('sender_containment_supervisor_required')



def _send(sock, value):
    raw = json.dumps(value,allow_nan=False,separators=(',',':')).encode()
    if len(raw)>60000:
        raise ValueError('sender_frame_oversize')
    sock.sendall(struct.pack('!I',len(raw))+raw)


def _recv(sock):
    def exact(n):
        data=b''
        while len(data)<n:
            part=sock.recv(n-len(data))
            if not part: raise EOFError('sender_closed')
            data+=part
        return data
    count=struct.unpack('!I',exact(4))[0]
    if not 0<count<=60000: raise ValueError('sender_frame_oversize')
    return json.loads(exact(count))


class SenderLease:
    """Sender-owned renewable monotonic lease. Denial/expiry cannot resurrect."""
    def __init__(self,projection,initial_deadline,wall_deadline):
        self.identity={k:projection[k] for k in ('guardianGeneration','storageGeneration','dispatchId','executionId','instance','startNonce','epoch')}
        self.deadline=min(initial_deadline,wall_deadline);self.wall=wall_deadline;self.sequence=0
        self.denied=False;self.lock=threading.Lock()
        self.binding=tuple(holder_binding(projection).items());self.operations=set();self.permit=None
    def check(self):
        with self.lock:
            if self.denied or time.monotonic()>=min(self.deadline,self.wall):
                self.denied=True;return False
            return True
    def invalidate(self):
        with self.lock:self.denied=True
    def write(self,send_deadline,write,*,permit=None):
        # Same lock as deny/renew. No select, SDK wait or blocking I/O inside.
        with self.lock:
            now=time.monotonic()
            if self.denied or now>=min(self.deadline,self.wall):
                self.denied=True
                raise PermissionError('sender_lease_expired')
            if type(send_deadline) not in (int,float) or not math.isfinite(send_deadline) or now>=send_deadline:
                self.denied=True
                raise PermissionError('sender_send_permit_expired')
            if permit is not None and (permit is not self.permit or permit.binding!=self.binding or now>=permit.deadline):
                self.denied=True;raise PermissionError('sender_permit_invalid')
            return write()

    def admit(self,command,deadline,binding):
        operation=command.get('operationId')
        if (type(operation) is not str or re.fullmatch('[0-9a-f]{64}',operation) is None
                or type(deadline) not in (int,float) or not math.isfinite(deadline)
                or not time.monotonic()<deadline<=time.monotonic()+2
                or tuple(binding.items())!=self.binding):
            raise PermissionError('sender_permit_invalid')
        with self.lock:
            if self.denied or time.monotonic()>=min(self.deadline,self.wall) or operation in self.operations:
                self.denied=True;raise PermissionError('sender_permit_denied')
            self.operations.add(operation)
            self.permit=WritePermit(operation,command['phase'],self.binding,min(deadline,self.deadline,self.wall))
            return self.permit

    def command(self,message):
        with self.lock:
            if (type(message) is not dict or set(message)!=set(self.identity)|{'action','sequence','deadline'}
                    or any(type(message[k]) is not type(v) or message[k]!=v for k,v in self.identity.items())
                    or type(message['sequence']) is not int or message['sequence']!=self.sequence+1):
                self.denied=True;raise PermissionError('sender_control_identity_invalid')
            now=time.monotonic()
            if self.denied or now>=min(self.deadline,self.wall):
                self.denied=True;raise PermissionError('sender_lease_expired')
            if message['action']=='deny' and message['deadline'] is None:
                self.denied=True
            elif (message['action']=='renew' and type(message['deadline']) in (int,float)
                    and math.isfinite(message['deadline']) and now<message['deadline']<=now+30
                    and message['deadline']>=self.deadline):
                self.deadline=min(message['deadline'],self.wall)
            else:
                self.denied=True;raise PermissionError('sender_renew_invalid')
            self.sequence=message['sequence']
            return {'sequence':self.sequence,'action':message['action'],'deny':self.denied}


def validate_phase_request(request,projection,config,cid,started):
    phase=request['phase'];target=request['containerId'];command=request['command']
    if phase not in ('create','start'):raise PermissionError('sender_phase_invalid')
    payload={'image':projection['executionCaps']['image'],'resources':projection['executionCaps']['resources'],
             'containerId':target,'daemonId':config['daemon_id'],'ownerId':config['owner_id']}
    expected={'guardianGeneration':projection['guardianGeneration'],'storageGeneration':projection['storageGeneration'],
              'phase':'docker_'+phase,'payloadDigest':digest(payload),'containerId':target,'daemonId':config['daemon_id']}
    if (type(command) is not dict or set(command)!=set(expected)|{'operationId'}
            or not exact_values({k:command[k] for k in expected},expected)
            or not exact_values(request['binding'],holder_binding(projection))
            or (phase=='create' and (cid is not None or target is not None))
            or (phase=='start' and (cid is None or started or target!=cid))):
        raise PermissionError('sender_phase_invalid')


def _sender_main(sock,control,config,projection,effect_request,initial_deadline,wall_deadline):
    """Spawned (not forked): no Node client or principal inherited."""
    sock.settimeout(3)
    engine=None; cid=None
    lease=SenderLease(projection,initial_deadline,wall_deadline)
    closed=threading.Event()
    def supervise():
        try:
            while not closed.is_set():
                if not lease.check(): break
                readable,_,_=select.select([control],[],[],.05)
                if readable:
                    control.settimeout(.5)
                    _send(control,lease.command(_recv(control)))
        except BaseException:
            lease.invalidate()
        finally:
            if not closed.is_set():
                lease.invalidate()
                if engine is not None and engine._frames is not None:
                    try: engine._frames.close()
                    except BaseException: pass
    watcher=threading.Thread(target=supervise,daemon=True);watcher.start()
    try:
        engine=RestrictedDockerEngine(config,projection,effect_request,lease)
        _send(sock,{'ready':True,'daemonId':engine.daemon_id})
        started=False;last_sequence=0
        while True:
            if not lease.check(): break
            readable,_,_=select.select([sock],[],[],.05)
            if not readable: continue
            sock.settimeout(3)
            request=_recv(sock)
            sock.settimeout(3)
            base_keys={'generation','phase','containerId'}
            phase=request.get('phase')
            expected_keys=(base_keys|{'command','binding','payload','sendDeadline','executionDeadline'} if phase=='exec'
                           else base_keys|{'command','binding','sendDeadline'} if phase in ('create','start') else base_keys)
            if request.get('generation')!=projection['guardianGeneration'] or set(request)!=expected_keys:
                raise PermissionError('sender_generation_invalid')
            phase=request['phase']
            if phase in ('create','start'):
                validate_phase_request(request,projection,config,cid,started)
                command=request['command']
                with engine.admitted(command,request['sendDeadline'],request['binding']):
                    if phase=='create':result=engine.create();cid=result['containerId']
                    else:started=True;result=engine.start(cid)
            elif phase=='exec' and started and request['containerId']==cid:
                command=request['command'];payload=request['payload']
                validate_exec_payload(payload)
                exact={'guardianGeneration':projection['guardianGeneration'],'storageGeneration':projection['storageGeneration'],
                       'containerId':cid,'daemonId':engine.daemon_id,'phase':'docker_exec','sequence':last_sequence+1,'slot':'tool:'+str(last_sequence+1),
                       **{k:payload[k] for k in ('language','maxRuntimeMs','sourceSha256','payloadDigest')}}
                if (type(command) is not dict or set(command)!=set(exact)|{'operationId'}
                        or any(type(command.get(k)) is not type(v) or command.get(k)!=v for k,v in exact.items())
                        or type(command['operationId']) is not str or re.fullmatch('[0-9a-f]{64}',command['operationId']) is None
                        or type(request['sendDeadline']) not in (int,float) or not math.isfinite(request['sendDeadline'])
                        or type(request['executionDeadline']) not in (int,float) or not math.isfinite(request['executionDeadline'])
                        or not time.monotonic()<request['sendDeadline']<=time.monotonic()+2
                        or not time.monotonic()<request['executionDeadline']<=min(lease.wall,time.monotonic()+payload['maxRuntimeMs']/1000)
                        or last_sequence+1>projection['executionCaps']['maxToolCalls']
                        or payload['maxRuntimeMs']>min(json.loads(projection['approvedPlanJson'])['timeSec'],projection['executionCaps']['resources']['wall_seconds'])*1000
                        or not lease.check()):
                    raise PermissionError('sender_exec_command_invalid')
                last_sequence+=1  # consumed before any transport write
                with engine.admitted(command,request['sendDeadline'],request['binding']):
                    result=engine.execute(cid,payload,request['executionDeadline'],lease=lease,send_deadline=request['sendDeadline'])
            elif phase=='observe' and cid is not None and request['containerId']==cid:
                result=getattr(engine,phase)(cid)
            else: raise PermissionError('sender_phase_invalid')
            _send(sock,result)
    except BaseException:
        # Closing the channel does not mean already sent effects did not occur.
        pass
    finally:
        closed.set();control.close()
        if engine is not None:
            if engine._frames is not None:engine._frames.close()
            if engine._attach is not None:engine._attach.close()
            if engine._snapshot is not None:engine._snapshot.close()
        sock.close()


class ContainmentLease:
    """Separate fixed-duration inspect/stop/remove authority, never business."""
    def __init__(self,deadline):self.deadline=deadline;self.wall=deadline
    def write(self,deadline,write):
        if time.monotonic()>=min(deadline,self.deadline):raise PermissionError('containment_expired')
        return write()


def _containment_fence(path,projection,config,*,require_create=False):
    import sqlite3
    from contextlib import closing
    from urllib.parse import quote
    candidate=Path(path)
    info=candidate.lstat()
    if (not candidate.is_absolute() or not stat.S_ISREG(info.st_mode) or info.st_uid!=os.geteuid()
            or info.st_mode&0o077 or info.st_nlink!=1):raise PermissionError('containment_fence_invalid')
    with closing(sqlite3.connect('file:'+quote(str(candidate),safe='/')+'?mode=ro',uri=True,timeout=.2)) as db:
        storage=db.execute('SELECT generation,storage FROM effect_storage').fetchone()
        boot=db.execute('SELECT binding FROM effect_boot').fetchone()
        if (storage!=(projection['guardianGeneration'],projection['storageGeneration']) or boot is None
                or json.loads(boot[0])!=projection):raise PermissionError('containment_binding_invalid')
        row=db.execute("SELECT command,result FROM effect_commands WHERE slot='container:0' AND phase='create'").fetchone()
        if row is None:
            if require_create:raise PermissionError('containment_create_unregistered')
            return None
        local=json.loads(row[0]);payload={'image':projection['executionCaps']['image'],'resources':projection['executionCaps']['resources'],
            'containerId':None,'daemonId':config['daemon_id'],'ownerId':config['owner_id']}
        expected={'semanticSlot':'container:0','phase':'create','phasePayloadDigest':digest(payload),
            'guardianGeneration':projection['guardianGeneration'],'storageGeneration':projection['storageGeneration'],
            'containerId':None,'daemonId':config['daemon_id']}
        if (set(local)!=set(expected)|{'operationId'} or not exact_values({k:local[k] for k in expected},expected)
                or type(local['operationId']) is not str or re.fullmatch('[0-9a-f]{64}',local['operationId']) is None):
            raise PermissionError('containment_create_invalid')
        receipt=json.loads(row[1]) if row[1] else None
        if receipt is None:return None
        cid=receipt.get('containerId')
        if receipt.get('daemonId')!=config['daemon_id'] or type(cid) is not str or not re.fullmatch('[0-9a-f]{64}',cid):
            raise PermissionError('containment_receipt_invalid')
        return cid


def _containment_record(path,identity,status,cid=None):
    import sqlite3
    from contextlib import closing
    from a1_guardian_effect_fence import canonical
    # Independent durable pending evidence; not a cleanup/usage/refund receipt.
    with closing(sqlite3.connect(path,timeout=.5)) as db,db:
        db.execute('PRAGMA synchronous=FULL')
        db.execute('CREATE TABLE IF NOT EXISTS wire_containment(sequence INTEGER PRIMARY KEY,identity TEXT NOT NULL,status TEXT NOT NULL,cid TEXT)')
        db.execute('INSERT INTO wire_containment(identity,status,cid) VALUES(?,?,?)',(canonical(identity),status,cid))


def containment_identity(config,projection):
    return {**holder_binding(projection),'daemonId':config['daemon_id'],'ownerId':config['owner_id'],
            'name':'bioagent-a1-'+hashlib.sha256(projection['dispatchId'].encode()).hexdigest()[:32]}


class ContainmentTarget:
    """Ownership identity only: policy drift must not prevent containment."""
    def __init__(self,config,projection):
        self.identity=containment_identity(config,projection)
        self.labels={'a1.owner':config['owner_id'],'a1.storage':projection['storageGeneration'],
            'a1.guardian':projection['guardianGeneration'],'a1.dispatch':projection['dispatchId'],
            'a1.binding':digest(holder_binding(projection))}
        self.wire=DockerWireClient(config);self.lease=ContainmentLease(time.monotonic()+30)
    def context(self):
        end=min(time.monotonic()+2,self.lease.deadline)
        return (lambda write:self.lease.write(end,write)),end
    def check_daemon(self):
        gate,end=self.context();info=self.wire.info(gate,end)
        if info.get('ID')!=self.identity['daemonId']:raise PermissionError('containment_daemon_mismatch')
    def inspect(self,cid=None,*,require_stopped=False):
        self.check_daemon()
        gate,end=self.context();obj=self.wire.inspect(cid or self.identity['name'],gate,end)
        if obj is None:return None
        found=obj.get('Id');config=obj.get('Config');labels=config.get('Labels') if type(config) is dict else None
        if (type(found) is not str or re.fullmatch('[0-9a-f]{64}',found) is None
                or (cid is not None and found!=cid) or obj.get('Name')!='/'+self.identity['name']
                or type(labels) is not dict
                or any(type(labels.get(k)) is not type(v) or labels.get(k)!=v for k,v in self.labels.items())):
            raise PermissionError('containment_identity_mismatch')
        if require_stopped and (type(obj.get('State')) is not dict or obj['State'].get('Running') is not False):
            raise PermissionError('containment_stop_unobserved')
        return obj
    def stop_remove(self,cid):
        # Recheck immutable ownership at the exact full CID before each effect;
        # image availability/config/resource compliance are business predicates.
        if self.inspect(cid) is None:raise PermissionError('containment_identity_unknown')
        gate,end=self.context();self.wire.stop(cid,gate,end)
        if self.inspect(cid,require_stopped=True) is None:raise PermissionError('containment_identity_unknown')
        gate,end=self.context();self.wire.remove(cid,gate,end)


def _containment_main(control,config,projection,fence_path):
    """Credential-free helper. EOF only grants the pre-registered exact target.

    Separate spawn/pipe is not proof of a separate systemd/cgroup kill domain.
    A bounded unresolved observation remains durable containment_pending.
    """
    identity=containment_identity(config,projection)
    cid=None
    try:
        if os.name!='posix' or os.geteuid()==0:raise PermissionError('containment_roles_invalid')
        validate_daemon_role_isolation(config)
        _containment_fence(fence_path,projection,config)
        _containment_record(fence_path,identity,'containment_pending_registered')
        control.settimeout(None);_send(control,{'containmentReady':True})
        # Only EOF is accepted. No method/path/CID can be supplied on this pipe.
        if control.recv(1)!=b'':raise PermissionError('containment_control_invalid')
        _containment_record(fence_path,identity,'containment_pending')
        cid=_containment_fence(fence_path,projection,config,require_create=True)
        target=ContainmentTarget(config,projection)
        # Lost-create recovery requires exact registered name and full holder
        # identity. A 404 remains pending; policy drift never widens ownership.
        while time.monotonic()<target.lease.deadline:
            obj=target.inspect(cid)
            if obj is None:
                _containment_record(fence_path,identity,'containment_pending_404',cid)
                time.sleep(.2);continue
            cid=obj['Id']
            _containment_record(fence_path,identity,'containment_identity_observed',cid)
            target.stop_remove(cid)
            _containment_record(fence_path,identity,'remove_ack_cleanup_unknown',cid)
            return
        _containment_record(fence_path,identity,'containment_pending_window_expired',cid)
    except BaseException:
        try:_containment_record(fence_path,identity,'containment_pending_unknown',cid)
        except BaseException:pass  # original durable pending registration remains
    finally:control.close()


class SupervisedDockerSender:
    """Single active bounded channel, hard child timeout, never retries."""
    def __init__(self, config, projection, effect_request, initial_deadline,wall_deadline=None,*,fence_path):
        if wall_deadline is None:wall_deadline=initial_deadline
        if (type(initial_deadline) not in (int,float) or not math.isfinite(initial_deadline)
                or not time.monotonic()<initial_deadline<=time.monotonic()+30
                or type(wall_deadline) not in (int,float) or not math.isfinite(wall_deadline) or wall_deadline<=time.monotonic()):
            raise PermissionError('sender_initial_lease_invalid')
        self.generation=projection['guardianGeneration'];self._binding=holder_binding(projection)
        self._identity={k:projection[k] for k in ('guardianGeneration','storageGeneration','dispatchId','executionId','instance','startNonce','epoch')}
        self._lock=threading.Lock();self._control_lock=threading.Lock();self._control_sequence=0;self._dead=False
        self._containment_lock=threading.Lock();self._containment_requested=False
        self._sock=None;self._control=None;self._supervisor_control=None
        self._process=None;self._supervisor=None;self._owned_sockets=[]
        self._fence_path=fence_path;self._containment_identity=containment_identity(config,projection)
        try:
            self._supervisor_control,supervisor_child=self._socket_pair()
            self._supervisor_control.settimeout(2)
            self._supervisor=multiprocessing.get_context('spawn').Process(target=_containment_main,
                args=(supervisor_child,config,projection,fence_path),daemon=False)
            self._supervisor.start();supervisor_child.close()
            if _recv(self._supervisor_control)!={'containmentReady':True}:
                raise PermissionError('containment_not_registered')
            if time.monotonic()>=min(initial_deadline,wall_deadline):
                raise PermissionError('sender_initial_lease_invalid')
            self._sock,child=self._socket_pair();self._sock.settimeout(3)
            self._control,child_control=self._socket_pair();self._control.settimeout(.5)
            self._process=multiprocessing.get_context('spawn').Process(target=_sender_main,
                args=(child,child_control,config,projection,effect_request,initial_deadline,wall_deadline),daemon=True)
            self._process.start();child.close();child_control.close()
            threading.Thread(target=self._watch_sender,daemon=True).start()
            ready=_recv(self._sock)
            if ready!={'ready':True,'daemonId':config['daemon_id']}:
                raise PermissionError('sender_identity_mismatch')
        except BaseException:
            self._abort_initialization()
            raise

    def _socket_pair(self):
        pair=socket.socketpair();self._owned_sockets.extend(pair);return pair

    @staticmethod
    def _reap(process):
        if process is None or process.pid is None:return
        process.join(timeout=.5)
        if process.is_alive():
            try:process.kill()
            except ProcessLookupError:pass
            process.join(timeout=.5)
        if process.is_alive():raise RuntimeError('sender_reap_unknown')

    def _abort_initialization(self):
        self._dead=True
        self.contain()  # explicit liveness EOF, including partially initialized cases
        for sock in self._owned_sockets:
            try:sock.close()
            except OSError:pass
        try:_containment_record(self._fence_path,self._containment_identity,'containment_pending_sender_init_failed')
        except Exception:pass  # no business request was exposed by this constructor
        for process in (self._process,self._supervisor):
            try:self._reap(process)
            except Exception:
                try:_containment_record(self._fence_path,self._containment_identity,'containment_pending_reap_unknown')
                except Exception:pass

    def send(self, phase, container_id=None,*,command=None,send_deadline=None):
        if not self._lock.acquire(timeout=0.1): raise RuntimeError('sender_busy')
        try:
            if self._dead: raise RuntimeError('sender_dead')
            message={'generation':self.generation,'phase':phase,'containerId':container_id}
            if phase in ('create','start'):
                if command is None or send_deadline is None:raise PermissionError('sender_phase_permit_required')
                message.update(command=command,sendDeadline=send_deadline,binding=self._binding)
            elif phase!='observe':raise PermissionError('sender_phase_invalid')
            _send(self._sock,message)
            return _recv(self._sock)
        except BaseException:
            self.close(); raise
        finally:
            self._lock.release()

    def control(self,action,deadline=None):
        if not self._control_lock.acquire(timeout=.1): raise RuntimeError('sender_control_busy')
        try:
            self._control_sequence+=1
            message={**self._identity,'action':action,'deadline':deadline,'sequence':self._control_sequence}
            _send(self._control,message)
            reply=_recv(self._control)
            if reply!={'sequence':self._control_sequence,'action':action,'deny':action=='deny'}:
                raise RuntimeError('sender_control_unknown')
            return reply
        except BaseException:
            self._control.close()  # EOF independently denies the sender.
            raise
        finally:self._control_lock.release()

    def execute(self,command,payload,send_deadline,execution_deadline):
        if not self._lock.acquire(timeout=.1): raise RuntimeError('sender_busy')
        try:
            if self._dead: raise RuntimeError('sender_dead')
            # A single write and bounded response, no sender-layer retry queue.
            self._sock.settimeout(max(.001,min(2,send_deadline-time.monotonic())))
            _send(self._sock,{'generation':self.generation,'phase':'exec','containerId':command['containerId'],
                             'command':command,'binding':self._binding,'payload':payload,'sendDeadline':send_deadline,'executionDeadline':execution_deadline})
            self._sock.settimeout(max(.001,execution_deadline-time.monotonic()+1))
            return _recv(self._sock)
        except BaseException:
            self.close();raise
        finally:
            if not self._dead:self._sock.settimeout(3)
            self._lock.release()

    def _watch_sender(self):
        self._process.join()
        self.contain()

    def contain(self):
        with self._containment_lock:
            if not self._containment_requested:
                self._containment_requested=True
                # EOF is the fixed takeover signal; no caller-selected target.
                if self._supervisor_control is not None:self._supervisor_control.close()
        return {'status':'containment_requested','cleanup':'unknown'}

    def close(self):
        self._dead=True
        self._sock.close()
        self._control.close()
        if self._process.is_alive():
            self._process.kill()
        self._process.join(timeout=1)
        self.contain()
