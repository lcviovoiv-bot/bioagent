"""Real Linux Docker engine for the existing A1 payload/input stream protocol.

No fixture, pull, shell, host mount, model key, or worker selected command. The
approved image must implement the reviewed /opt/bioagent/bin/a1-payload bootstrap.
Create/start and sealed input are implemented; execution frames require their own
future online admissions and are explicitly refused. This does not enable A1.
Only a separately spawned trusted sender constructs this engine.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile
import multiprocessing
import socket
import struct
import threading
import time
import select
import math
from a1_guardian_effect_fence import validate_exec_payload,digest

from a1_docker_policy import ResourceEnvelope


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
    def __init__(self, config, projection, effect_request):
        if os.name != 'posix' or os.geteuid() == 0:
            raise PermissionError('restricted_engine_linux_nonroot_required')
        self.config = dict(config)
        self.projection = dict(projection)
        self.image = projection['executionCaps']['image']
        if self.image not in config['approved_images'] or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._:/-]{0,240}@sha256:[0-9a-f]{64}', self.image):
            raise PermissionError('restricted_engine_image_denied')
        self.resources = ResourceEnvelope(**projection['executionCaps']['resources'])
        self.resources.validate()
        cli = Path(config['docker_cli'])
        if not cli.is_absolute() or cli.is_symlink() or not cli.is_file():
            raise PermissionError('restricted_engine_cli_invalid')
        for item in (cli, *cli.parents):
            info = item.stat()
            if info.st_uid != 0 or info.st_mode & 0o022:
                raise PermissionError('restricted_engine_cli_untrusted')
        endpoint = config['docker_socket']
        info = validate_daemon_role_isolation(config)
        for parent in Path(endpoint).parents:
            parent_info=parent.stat()
            if parent_info.st_uid not in (0,os.geteuid(),config['daemon_socket_uid']) or parent_info.st_mode&0o022:
                raise PermissionError('restricted_engine_socket_directory_invalid')
        self._temp = tempfile.TemporaryDirectory(prefix='guardian-docker-')
        self._env = {'PATH':'/usr/bin:/bin','HOME':self._temp.name,'DOCKER_CONFIG':self._temp.name}
        self._base = [str(cli),'--host','unix://' + endpoint]
        self.daemon_id = self._daemon()
        if self.daemon_id != config['daemon_id']:
            raise PermissionError('restricted_engine_daemon_mismatch')
        image = self._json('image','inspect',self.image)[0]
        if self.image not in (image.get('RepoDigests') or []) or image['Config'].get('Volumes'):
            raise PermissionError('restricted_engine_image_mismatch')
        self._image_id = image['Id']
        # Image metadata is allowlisted by digest; no host environment is inherited.
        self._image_env = image['Config'].get('Env') or []
        self.name = 'bioagent-a1-' + hashlib.sha256(projection['dispatchId'].encode()).hexdigest()[:32]
        self.labels = {'a1.owner':config['owner_id'], 'a1.storage':projection['storageGeneration'],
                       'a1.guardian':projection['guardianGeneration'],'a1.dispatch':projection['dispatchId']}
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
        snapshot=seal_vault_snapshot(store=store,snapshot=request['stagedInputs'],receipts=request['inputReceipts'],
            run_id=manifest['runId'],revision=manifest['revision'],input_hash=manifest['inputHash'],
            file_ids=[item['fileId'] for item in manifest['inputs']],authorize=authorize)
        inputs={'requestDigest':self.projection['requestDigest'],'inputs':[
            {'alias':'f_'+item['fileId'],'size':item['sizeBytes'],'sha256':item['sha256']} for item in manifest['inputs']]}
        return snapshot,inputs

    def _run(self, *args, timeout=2):
        # Output is written to a bounded regular file, not accumulated PIPE data.
        # CLI hard timeout is a transport bound, never a proof of no daemon effect.
        with tempfile.TemporaryFile() as output:
            proc = subprocess.Popen(self._base + list(args), env=self._env,
                                    stdin=subprocess.DEVNULL,stdout=output,stderr=subprocess.DEVNULL)
            try:
                proc.wait(timeout=timeout)
            except BaseException:
                proc.kill(); proc.wait(timeout=1)
                raise
            if proc.returncode != 0 or output.tell() > 48000:
                raise RuntimeError('restricted_engine_response_unknown')
            output.seek(0)
            return output.read(48001).decode('utf-8').strip()

    def _json(self, *args):
        return json.loads(self._run(*args))

    def _daemon(self):
        info = self._json('info','--format','{{json .}}')
        if (info.get('OSType') != 'linux' or info.get('CgroupVersion') != '2'
                or not all(info.get(x) is True for x in ('MemoryLimit','SwapLimit','CpuCfsQuota','PidsLimit'))):
            raise PermissionError('restricted_engine_isolation_unavailable')
        daemon=info.get('ID')
        if type(daemon) is not str or re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}',daemon) is None:
            raise PermissionError('restricted_engine_daemon_identity_invalid')
        return daemon

    def create(self):
        if self._daemon() != self.daemon_id:
            raise PermissionError('restricted_engine_daemon_changed')
        r = self.resources
        args = ['create','--pull=never','--name',self.name,'--interactive','--network=none','--read-only',
                '--user=65534:65534','--cap-drop=ALL','--security-opt=no-new-privileges',
                '--pids-limit',str(r.pids),'--memory',str(r.payload_memory_mib*1048576),
                '--memory-swap',str(r.payload_memory_mib*1048576),'--cpus',str(r.payload_cpu_millis/1000),
                '--no-healthcheck','--log-driver=local','--log-opt=max-size=32k','--log-opt=max-file=1','--log-opt=compress=false',
                '--tmpfs',f'/work:rw,nosuid,nodev,noexec,size={r.scratch_mib}m,mode=0700,uid=65534,gid=65534',
                '--entrypoint','/opt/bioagent/bin/a1-payload']
        for key,value in self.labels.items():
            args += ['--label',key+'='+value]
        args += [self.image]
        cid = self._run(*args)
        if not re.fullmatch('[0-9a-f]{64}',cid):
            raise RuntimeError('restricted_engine_create_unknown')
        self.verify(cid, require_stopped=True)
        return {'containerId':cid,'daemonId':self.daemon_id}

    def verify(self, cid, *, require_stopped=False):
        if not re.fullmatch('[0-9a-f]{64}',cid) or self._daemon() != self.daemon_id:
            raise PermissionError('restricted_engine_identity_invalid')
        rows = self._json('container','inspect',cid)
        if len(rows) != 1:
            raise PermissionError('restricted_engine_identity_invalid')
        obj = rows[0]; h = obj['HostConfig']; c = obj['Config']; r = self.resources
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
        from a1_docker_deadline_stream import DeadlinePipe
        from a1_docker_input_stream import send_sealed
        from a1_docker_transport import A1DockerTransport
        from a1_docker_frames import A1FrameClient
        from a1_guardian_payload_bootstrap import MAGIC,MAX_MANIFEST
        self._attach=subprocess.Popen(self._base+['start','--attach','--interactive',cid],env=self._env,
            stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,bufsize=0)
        stream=DeadlinePipe(self._attach.stdin.fileno(),direction='write',timeout=2)
        try:
            raw=json.dumps(self._input_manifest,separators=(',',':'),allow_nan=False).encode()
            if len(raw)>MAX_MANIFEST: raise ValueError('guardian_input_manifest_oversize')
            header=memoryview(MAGIC+struct.pack('!I',len(raw))+raw)
            while header:
                written=stream.write(header); header=header[written:]
            send_sealed(stream,self._snapshot,self._input_manifest)
        finally:
            stream.close(); self._snapshot.close()
        self._frames=A1FrameClient(A1DockerTransport(self._attach,write_gate=self._guarded_frame_write))
        self._frames.ready(1)
        if self.verify(cid)['State'].get('Running') is not True:
            raise PermissionError('guardian_started_observation_missing')
        return {'containerId':cid,'daemonId':self.daemon_id,'started':True,'payloadReady':True}

    def _guarded_frame_write(self,write):
        if self._frame_gate is None:raise PermissionError('sender_frame_not_admitted')
        lease,send_deadline,execution_deadline=self._frame_gate
        return lease.write(min(send_deadline,execution_deadline),write)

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
        try:
            response=self._frames.execute(payload['language'],source,remaining)
        finally:
            self._frame_gate=None
        if type(response) is not dict: raise ValueError('guardian_exec_response_unknown')
        return {'containerId':cid,'daemonId':self.daemon_id,'frame':response,'responseDigest':digest(response)}

    def observe(self, cid):
        obj = self.verify(cid)
        state = obj['State']
        result = {'containerId':cid,'daemonId':self.daemon_id,'running':state['Running'],
                  'exitCode':state['ExitCode'],'oomKilled':state['OOMKilled'],'cleanup':'unknown'}
        return result

    def cleanup(self, cid):
        self.verify(cid)
        self._run('stop','--time','1',cid,timeout=2)
        stopped = self.verify(cid,require_stopped=True)
        # An actual stopped daemon observation is useful evidence, but does not
        # prove cgroup descendants/usage reconciliation; retain unknown globally.
        self._run('rm',cid)
        if self._frames is not None: self._frames.close()
        if self._attach is not None and self._attach.poll() is None:
            self._attach.kill(); self._attach.wait(timeout=1)
        return {'containerId':cid,'daemonId':self.daemon_id,'observedStopped':not stopped['State']['Running'],
                'removeAcknowledged':True,'cleanup':'unknown'}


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
    def check(self):
        with self.lock:
            if self.denied or time.monotonic()>=min(self.deadline,self.wall):
                self.denied=True;return False
            return True
    def invalidate(self):
        with self.lock:self.denied=True
    def write(self,send_deadline,write):
        # Same lock as deny/renew. No select, SDK wait or blocking I/O inside.
        with self.lock:
            now=time.monotonic()
            if self.denied or now>=min(self.deadline,self.wall):
                self.denied=True
                raise PermissionError('sender_lease_expired')
            if type(send_deadline) not in (int,float) or not math.isfinite(send_deadline) or now>=send_deadline:
                self.denied=True
                raise PermissionError('sender_send_permit_expired')
            return write()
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
        engine=RestrictedDockerEngine(config,projection,effect_request)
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
            expected_keys=base_keys|{'command','payload','sendDeadline','executionDeadline'} if request.get('phase')=='exec' else base_keys
            if request.get('generation')!=projection['guardianGeneration'] or set(request)!=expected_keys:
                raise PermissionError('sender_generation_invalid')
            phase=request['phase']
            if phase=='create' and cid is None and request['containerId'] is None:
                result=engine.create(); cid=result['containerId']
            elif phase=='start' and cid is not None and not started and request['containerId']==cid:
                started=True; result=engine.start(cid)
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
                result=engine.execute(cid,payload,request['executionDeadline'],lease=lease,send_deadline=request['sendDeadline'])
            elif phase in ('observe','cleanup') and cid is not None and request['containerId']==cid:
                result=getattr(engine,phase)(cid)
            else: raise PermissionError('sender_phase_invalid')
            _send(sock,result)
    except BaseException:
        # Closing the channel does not mean already sent effects did not occur.
        pass
    finally:
        closed.set();control.close()
        if engine is not None and cid is not None:
            try: engine.cleanup(cid)
            except BaseException: pass  # still unknown, no cleanup receipt
        sock.close()


class SupervisedDockerSender:
    """Single active bounded channel, hard child timeout, never retries."""
    def __init__(self, config, projection, effect_request, initial_deadline,wall_deadline=None):
        self.generation=projection['guardianGeneration']
        self._lock=threading.Lock(); self._dead=False
        self._sock, child=socket.socketpair()
        self._control,child_control=socket.socketpair();self._control.settimeout(.5)
        self._control_lock=threading.Lock();self._control_sequence=0
        self._identity={k:projection[k] for k in ('guardianGeneration','storageGeneration','dispatchId','executionId','instance','startNonce','epoch')}
        if wall_deadline is None: wall_deadline=initial_deadline
        self._sock.settimeout(3)
        if not time.monotonic()<initial_deadline<=time.monotonic()+30:
            self._sock.close(); child.close(); raise PermissionError('sender_initial_lease_invalid')
        self._process=multiprocessing.get_context('spawn').Process(target=_sender_main,args=(child,child_control,config,projection,effect_request,initial_deadline,wall_deadline),daemon=True)
        self._process.start(); child.close();child_control.close()
        try:
            ready=_recv(self._sock)
            if ready!={'ready':True,'daemonId':config['daemon_id']}:
                raise PermissionError('sender_identity_mismatch')
        except BaseException:
            self.close(); raise

    def send(self, phase, container_id=None):
        if not self._lock.acquire(timeout=0.1): raise RuntimeError('sender_busy')
        try:
            if self._dead: raise RuntimeError('sender_dead')
            _send(self._sock,{'generation':self.generation,'phase':phase,'containerId':container_id})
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
                             'command':command,'payload':payload,'sendDeadline':send_deadline,'executionDeadline':execution_deadline})
            self._sock.settimeout(max(.001,execution_deadline-time.monotonic()+1))
            return _recv(self._sock)
        except BaseException:
            self.close();raise
        finally:
            if not self._dead:self._sock.settimeout(3)
            self._lock.release()

    def close(self):
        self._dead=True
        self._sock.close()
        self._control.close()
        if self._process.is_alive():
            self._process.kill()
        self._process.join(timeout=1)
