"""Trusted launcher for A1 bootstrap and the generation-bound effect fence.

Instantiate only under an independently provisioned guardian UID/private directory.
The RPC receives a gateway, never this object or its principal. There is no automatic
deployment, credential creation, model-provider fallback, or production-ready claim.
"""
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import secrets
import sqlite3
import stat
import threading
import time
import sys
import argparse
import signal

if __name__=='__main__':
    # -I deliberately omits script-directory imports. Only this explicit
    # operator-selected source directory supplies the fixed sibling modules.
    sys.path.insert(0,str(Path(__file__).resolve().parent))

from a1_guardian_effect_fence import EffectFence, canonical, digest,build_exec_payload,validate_exec_payload
from a1_guardian_ipc import GuardianServer, GuardianIPCError
from a1_guardian_restricted_engine import SupervisedDockerSender,validate_daemon_role_isolation
from a1_node_grant_client import GuardianNodeClient, GuardianServiceConfig


def _journal(path, uid):
    path=Path(path)
    if not path.is_absolute(): raise PermissionError('guardian_storage_invalid')
    for item in (path.parent,*path.parents[1:]):
        info=item.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid not in (0,uid) or info.st_mode&0o022:
            raise PermissionError('guardian_storage_invalid')
    if path.parent.stat().st_uid!=uid or path.parent.stat().st_mode&0o077:
        raise PermissionError('guardian_private_storage_required')
    try:
        fd=os.open(path,os.O_CREAT|os.O_EXCL|os.O_WRONLY|os.O_NOFOLLOW,0o600)
        os.close(fd)
    except FileExistsError:
        pass
    info=path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid!=uid or info.st_mode&0o077 or info.st_nlink!=1:
        raise PermissionError('guardian_storage_invalid')
    with closing(sqlite3.connect(path,timeout=.2)) as db, db:
        existing=db.execute("SELECT name FROM sqlite_master WHERE name='effect_storage'").fetchone()
        row=db.execute('SELECT storage FROM effect_storage').fetchone() if existing else None
    return str(path),row[0] if row else secrets.token_hex(32)


class AuthorizedGuardianDispatcher:
    """One immutable holder per process/storage, async work and independent control.

    accepted means durable receipt only; bootstrap must subsequently return start.
    Any uncertain admission/send/commit quarantines this holder without replay.
    """
    def __init__(self, *, service_config, journal_path, engine_config, expected_principal):
        if type(service_config) is not GuardianServiceConfig:
            raise ValueError('guardian_service_config_invalid')
        self._node=GuardianNodeClient.from_service_config(service_config)
        self._path,storage=_journal(journal_path,service_config.guardian_uid)
        self._generation=secrets.token_hex(32)
        self._fence=EffectFence(self._path,self._generation,storage)
        self._storage=storage
        self._engine_config=dict(engine_config)
        self._principal=dict(expected_principal)
        self._lock=threading.Lock()
        self._authority_lock=threading.Lock();self._effect_lock=threading.Lock()
        self._controller_capability=secrets.token_hex(32)
        self._stop=threading.Event()
        self._lifecycle()
        self._sender=None; self._envelope=None; self._projection=None
        self._execution_thread=None
        self._state='reconcile' if not self._fence._fresh else 'ready'
        self._locator=None; self._deadline=0;self._wall_deadline=0;self._container_id=None
        # Holder rotation: a committed close means every effect has a recorded
        # outcome, so the next process start may archive this journal and begin
        # with fresh storage. The marker is only written for committed closes;
        # a crash or an uncertain close keeps the journal for reconciliation.
        self._rotation_requested=threading.Event()
        with closing(sqlite3.connect(self._path,timeout=.2)) as db, db:
            db.execute('CREATE TABLE IF NOT EXISTS authorized_intent(singleton INTEGER PRIMARY KEY CHECK(singleton=1), envelope TEXT NOT NULL, request TEXT NOT NULL)')
            row=db.execute('SELECT envelope,request FROM authorized_intent').fetchone()
            if row:
                self._envelope=json.loads(row[0]); request=json.loads(row[1])
                self._locator={'runId':request['runId'],'revision':request['revision']}
                self._state='reconcile'

    def _reply(self,status):
        result={'status':status}
        if self._locator: result.update(self._locator)
        if self._envelope:
            result.update({'dispatchId':self._envelope['dispatchId'],'requestDigest':self._envelope['requestDigest']})
        return result

    def data(self,method,params):
        if method=='status': return self.control(method,params)
        if method!='execute' or type(params) is not dict or set(params)!={'operationId','payload'}:
            raise ValueError('guardian_request_invalid')
        payload=params['payload']
        if type(payload) is not dict or set(payload)!={'kind','envelope','effectRequest'} or payload['kind']!='authorized_dispatch':
            raise ValueError('guardian_request_invalid')
        envelope=payload['envelope']; request=payload['effectRequest']
        from a1_node_grant_client import holder_body
        holder_body(envelope)
        if params['operationId']!=envelope['dispatchId'] or type(request) is not dict:
            raise ValueError('guardian_request_invalid')
        # Validate exact effect bytes before reserving local work. The full
        # projection/plan/budget comparison follows the guardian's own bootstrap.
        from a1_authorized_dispatch import canonical_digest
        if (canonical_digest(request)!=envelope['requestDigest'] or type(request.get('runId')) is not str
                or type(request.get('revision')) is not int or not 1<=request['revision']<=9007199254740991):
            raise ValueError('guardian_request_invalid')
        with self._lock:
            if self._state!='ready':
                if envelope!=self._envelope or self._locator!={'runId':request['runId'],'revision':request['revision']}:
                    raise PermissionError('guardian_holder_conflict')
                return self._reply('reconcile')
            if self._stop.is_set(): return self._reply('deny_committed')
            with self._lifecycle():
                if self._closing:return self._reply(self._state)
                epoch=self._epoch
            with closing(sqlite3.connect(self._path,timeout=.2)) as db, db:
                db.execute('INSERT INTO authorized_intent VALUES(1,?,?)',(canonical(envelope),canonical(request)))
            with self._lifecycle():
                self._envelope=envelope; self._locator={'runId':request['runId'],'revision':request['revision']}
                if not self._active(epoch):return self._reply(self._state)
                self._state='accepted'
                self._execution_thread=threading.Thread(target=self._execute,args=(request,),daemon=True)
                self._execution_pending=True
                self._execution_started=False
                self._execution_start_complete=threading.Event()
                thread=self._execution_thread;start_complete=self._execution_start_complete
            try:
                thread.start()
                with self._lifecycle():self._execution_started=True
            except BaseException:
                self._close_lifecycle(quarantine=True)
                raise
            finally:start_complete.set()
            with self._lifecycle():return self._reply('accepted' if self._active(epoch) else self._state)

    def _lifecycle(self):
        # Supports legacy __new__ fixtures; initialized before production publication.
        lock=self.__dict__.setdefault('_lifecycle_lock',threading.Lock())
        with lock:
            for key,value in (('_epoch',0),('_closing',False),('_creating',False),('_bootstrapping',False),('_execution_pending',False),('_execution_started',False),('_execution_start_complete',threading.Event()),('_launches',0),('_launch_unresolved',False),('_stop_evidence',[])):
                self.__dict__.setdefault(key,value)
        return lock

    def _active(self,epoch,sender=None):
        return not self._closing and self._epoch==epoch and (sender is None or self._sender is sender)

    def _require_active(self,epoch,sender=None):
        with self._lifecycle():
            if not self._active(epoch,sender):raise PermissionError('guardian_lifecycle_closed')

    def _deny_sender(self,sender,epoch):
        with self._lifecycle():
            if self._has_deny_ack(sender,epoch):return True
        ack=None
        try:ack=sender.control('deny')
        except BaseException:pass
        valid=(type(ack) is dict and set(ack)=={'sequence','action','deny'}
               and type(ack['sequence']) is int and ack['sequence']>0
               and ack['action']=='deny' and ack['deny'] is True)
        # ACK fences EXEC frames only, not Docker create/start or cleanup.
        with self._lifecycle():
            self._stop_evidence.append({'epoch':epoch,'sender':sender,'ack':ack,'execDenied':valid})
            return self._has_deny_ack(sender,epoch)

    def _has_deny_ack(self,sender,epoch):
        return any(e.get('sender') is sender and e['epoch']==epoch and e.get('execDenied') is True
                   for e in self._stop_evidence)

    def _close_lifecycle(self,quarantine=False):
        with self._lifecycle():
            if not self._closing:self._closing=True;self._epoch+=1
            self._stop.set()
            epoch=self._epoch;sender=self._sender
            self._launch_unresolved |= self._execution_pending or self._bootstrapping or self._creating or bool(self._launches)
            unresolved=self._launch_unresolved
            self._state='cancel_requested'
        denied=self._deny_sender(sender,epoch) if sender is not None else True
        # SQLite must never delay independent sender denial.
        try:result=self._fence.quarantine() if quarantine else self._fence.stop()
        except BaseException:result={'status':'cancel_requested'}
        with self._lifecycle():
            denied=sender is None or self._has_deny_ack(sender,epoch)
            committed=(result.get('status')=='deny_committed' and denied and not unresolved
                       and not self._creating and not self._launches)
            self._state='deny_committed' if committed else 'cancel_requested'
            self._stop_evidence.append({'epoch':epoch,'sender':sender,'fence':result,'launchUnresolved':bool(unresolved)})
            answer={'status':self._state,'cleanup':'unknown','drained':'unknown'}
            # Nothing to reconcile when no holder was ever accepted, even if
            # this close is not "committed": stopping a fresh guardian must not
            # poison its journal with denied=1 for the next start.
            clean=committed or self._envelope is None
        if clean:self._mark_clean_close()
        return answer

    def _mark_clean_close(self):
        """Leave a marker so the next start may archive this holder's journal.

        Only a committed close reaches here: every admitted effect has a recorded
        outcome and no launch is unresolved. A crash or uncertain close leaves no
        marker, so the next start reconciles the existing journal instead of
        starting fresh.
        """
        try:
            fd=os.open(self._path+'.clean',os.O_CREAT|os.O_WRONLY|os.O_NOFOLLOW,0o600)
            try:os.write(fd,b'clean\n')
            finally:os.close(fd)
            self._rotation_requested.set()
        except BaseException:
            pass

    def control(self,method,params):
        if type(params) is not dict or params!=self._locator:raise PermissionError('guardian_locator_invalid')
        if method=='status':return self._reply(self._state if self._state in ('accepted','running','reconcile','execution_unknown','deny_committed','cancel_requested') else 'execution_unknown')
        if method!='stop':raise ValueError('guardian_method_invalid')
        return self._reply(self._close_lifecycle()['status'])

    def _renew_once(self, force=False):
        with self._lifecycle():
            if self._closing:return False
            epoch=self._epoch;sender=self._sender;old=self._deadline;wall=self._wall_deadline
        began=time.monotonic()
        response=self._node_call('renew',self._envelope['dispatchId'],self._envelope)
        duration=response.get('leaseDurationMs');now=response.get('serverNowMs');until=response.get('leaseUntil')
        if (response.get('action')!='continue' or type(duration) is not int or not 3000<duration<=30000
                or type(now) is not int or type(until) is not int or until-now!=duration):
            raise PermissionError('guardian_renew_unknown')
        deadline=began+duration/1000-3
        with self._lifecycle():
            if not self._active(epoch,sender) or self._sender is not sender or self._deadline!=old or (not force and time.monotonic()>=old):return False
        if sender is not None:sender.control('renew',min(deadline,wall))
        with self._lifecycle():
            if (not self._active(epoch,sender) or self._sender is not sender
                    or self._deadline!=old or (not force and time.monotonic()>=old)):return False
            self._deadline=deadline
        return True

    def _renew(self):
        while not self._stop.wait(5):
            try:
                if not self._renew_once():return
            except BaseException:self._quarantine();return

    def _node_call(self,name,*args):
        if not self._authority_lock.acquire(timeout=.5): raise RuntimeError('guardian_authority_busy')
        try:return getattr(self._node,name)(*args)
        finally:self._authority_lock.release()

    def _quarantine(self):
        self._close_lifecycle(quarantine=True)

    def _execute(self,request):
        try:
            from a1_node_grant_client import validate_projection
            with self._lifecycle():
                self._execution_pending=False
                if self._closing:return
                epoch=self._epoch;self._bootstrapping=True
            began=time.monotonic()
            response=self._node_call('bootstrap',self._envelope['dispatchId'],self._envelope,self._generation,self._storage)
            if response.get('action')!='start':
                self._close_lifecycle(); return
            projection=validate_projection(response['projection'],self._envelope,request,self._principal,self._generation,self._storage)
            deadline=began+projection['leaseDurationMs']/1000-3
            wall=began+projection['executionCaps']['resources']['wall_seconds']
            self._require_active(epoch)
            if time.monotonic()>=deadline:raise PermissionError('guardian_bootstrap_expired')
            self._fence.install(projection)
            with self._lifecycle():
                if not self._active(epoch):return
                self._projection=projection;self._deadline=deadline;self._wall_deadline=wall
                self._creating=True
            sender=None
            try:
                sender=SupervisedDockerSender(self._engine_config,projection,request,deadline,wall,fence_path=self._path)
                with self._lifecycle():
                    adopted=self._active(epoch)
                    if adopted:self._sender=sender;self._bootstrapping=False
                    denial_epoch=self._epoch
                if not adopted:
                    self._deny_sender(sender,denial_epoch);sender.close();return
            finally:
                with self._lifecycle():self._creating=False
            # Sender construction (spawn children, engine inspection) can consume
            # most of the bootstrap lease. Refresh once synchronously so create /
            # start / exec run inside a fresh holder window.
            if not self._renew_once(force=True): raise PermissionError('guardian_renew_unknown')
            threading.Thread(target=self._renew,daemon=True).start()
            with self._effect_lock:
                created=self._phase('create',None)
                self._node_call('fence_report',self._envelope['dispatchId'],self._envelope,
                    {**created['command'],'containerId':created['receipt']['containerId'],'observation':'created'})
                started=self._phase('start',created['receipt']['containerId'])
                self._node_call('fence_report',self._envelope['dispatchId'],self._envelope,
                    {**started['command'],'observation':'started'})
                with self._lifecycle():
                    if not self._active(epoch,sender):return
                    self._container_id=created['receipt']['containerId'];self._state='running'
            until=time.monotonic()+min(projection['executionCaps']['resources']['wall_seconds'],
                                       projection['executionCaps']['resources']['cumulative_cpu_millis']/projection['executionCaps']['resources']['payload_cpu_millis'])
            while not self._stop.wait(.2):
                if time.monotonic()>=min(until,self._deadline):
                    self._close_lifecycle(); break
                if not self._effect_lock.acquire(blocking=False):continue
                try:observed=self._sender.send('observe',created['receipt']['containerId'])
                finally:self._effect_lock.release()
                if observed.get('running') is False:
                    self._persist_observation(observed)
                    self._close_lifecycle(); break
            if not self._effect_lock.acquire(timeout=1):raise RuntimeError('guardian_effect_still_inflight')
            try:self._persist_observation(self._sender.contain())
            finally:self._effect_lock.release()
            # Output and stopped observations are local evidence only. No usage
            # settlement/cleanup backing verifier exists in this narrow slice.
            with self._lifecycle():
                if not self._closing:self._state='execution_unknown'
        except BaseException:
            self._quarantine()
        finally:
            with self._lifecycle():self._bootstrapping=False
            if self._sender is not None: self._sender.close()

    def _persist_observation(self,observation):
        with closing(sqlite3.connect(self._path,timeout=.2)) as db, db:
            db.execute('CREATE TABLE IF NOT EXISTS sender_observations(sequence INTEGER PRIMARY KEY, body TEXT NOT NULL)')
            db.execute('INSERT INTO sender_observations(body) VALUES(?)',(canonical(observation),))

    def shutdown(self):
        """Bounded best-effort service stop, never a cleanup/settlement receipt."""
        result=self._close_lifecycle()
        with self._lifecycle():
            thread=self._execution_thread;start_complete=self._execution_start_complete
        if thread is not None:
            until=time.monotonic()+4
            # Publication precedes start outside the lifecycle lock. Never join
            # an unstarted thread; a late entry observes the permanent latch.
            start_complete.wait(timeout=max(0,until-time.monotonic()))
            with self._lifecycle():started=self._execution_started
            if started:thread.join(timeout=max(0,until-time.monotonic()))
        if self._sender is not None:self._sender.close()
        return result

    def _phase(self,phase,cid):
        with self._lifecycle():
            epoch=self._epoch;sender=self._sender
            if not self._active(epoch,sender):raise PermissionError('guardian_lifecycle_closed')
        p=self._projection
        payload={'image':p['executionCaps']['image'],'resources':p['executionCaps']['resources'],'containerId':cid,
                 'daemonId':self._engine_config['daemon_id'],'ownerId':self._engine_config['owner_id']}
        command={'guardianGeneration':self._generation,'storageGeneration':self._storage,'operationId':secrets.token_hex(32),
                 'phase':'docker_'+phase,'payloadDigest':digest(payload),'containerId':cid,'daemonId':self._engine_config['daemon_id']}
        began=time.monotonic()
        result=self._node_call('effect_admit',self._envelope['dispatchId'],self._envelope,command)
        if (result.get('schema')!=1 or result.get('action')!='admit' or result.get('slot')!='container:0'
                or result.get('dispatchId')!=p['dispatchId'] or any(result.get(k)!=v for k,v in command.items())):
            raise PermissionError('guardian_admission_mismatch')
        now,end=result.get('serverNowMs'),result.get('deadlineMs')
        if type(now) is not int or type(end) is not int or not 0<end-now<=2000:
            raise PermissionError('guardian_admission_deadline')
        deadline=min(self._deadline,self._wall_deadline,began+(end-now)/1000-.1)
        local={'operationId':command['operationId'],'semanticSlot':'container:0','phase':phase,
               'phasePayloadDigest':command['payloadDigest'],'guardianGeneration':self._generation,'storageGeneration':self._storage,
               'containerId':cid,'daemonId':command['daemonId']}
        admission={**p,**local}
        if not self._fence.begin_send(local,admission,deadline): raise PermissionError('guardian_reconcile_only')
        with self._lifecycle():
            if not self._active(epoch,sender):raise PermissionError('guardian_lifecycle_closed')
            self._launches+=1
        try:
            receipt=sender.send(phase,cid,command=command,send_deadline=deadline)
            self._fence.finish(command['operationId'],receipt)
        except BaseException:
            self._fence.finish(command['operationId'])
            raise
        finally:
            with self._lifecycle():self._launches-=1
        self._require_active(epoch,sender)
        return {'command':command,'receipt':receipt}

    def controller(self,method,params):
        """Only the separately UID-authenticated controller socket invokes this."""
        if method=='finish':
            # The controller is the session's execution driver: once every
            # admitted frame has a recorded outcome it may end its own holder.
            # Closing stops renewals, denies further sends and settles nothing;
            # the node still decides the run's terminal state.
            keys={'capability','runId','revision','requestDigest'}
            if (type(params) is not dict or set(params)!=keys
                    or type(params['capability']) is not str or not secrets.compare_digest(params['capability'],self._controller_capability)
                    or self._locator!={k:params[k] for k in ('runId','revision')}
                    or self._envelope is None or params['requestDigest']!=self._envelope['requestDigest']):
                raise PermissionError('guardian_controller_denied')
            return self._reply(self._close_lifecycle()['status'])
        keys={'capability','runId','revision','requestDigest','language','sourceBase64','maxRuntimeMs'}
        if (method!='execute' or type(params) is not dict or set(params)!=keys
                or type(params['capability']) is not str or not secrets.compare_digest(params['capability'],self._controller_capability)
                or self._locator!={k:params[k] for k in ('runId','revision')}
                or self._envelope is None or params['requestDigest']!=self._envelope['requestDigest']):
            raise PermissionError('guardian_controller_denied')
        import base64
        try:
            encoded=params['sourceBase64']
            if type(encoded) is not str or len(encoded)>43692:raise ValueError()
            raw=base64.b64decode(encoded,validate=True)
            if base64.b64encode(raw).decode('ascii')!=encoded:raise ValueError()
            source=raw.decode('utf-8','strict')
        except (ValueError,UnicodeError):raise ValueError('guardian_exec_payload_invalid') from None
        return self.execute_frame(params['language'],source,params['maxRuntimeMs'])

    def execute_frame(self,language,source,max_runtime_ms):
        payload=build_exec_payload(language,source,max_runtime_ms)
        if not self._effect_lock.acquire(timeout=.1):raise RuntimeError('guardian_effect_busy')
        command=None;allocated=False
        try:
            if self._state!='running' or self._stop.is_set() or self._container_id is None:
                raise PermissionError('guardian_exec_not_running')
            began=time.monotonic()
            execution_deadline=began+max_runtime_ms/1000
            if execution_deadline>self._wall_deadline or began>=self._deadline:
                raise PermissionError('guardian_exec_budget_denied')
            local=self._fence.allocate_exec(payload,self._container_id,self._engine_config['daemon_id']);allocated=True
            command={k:local[k] for k in ('guardianGeneration','storageGeneration','operationId','sequence','containerId','daemonId','language','sourceSha256','maxRuntimeMs')}
            command.update(phase='docker_exec',slot=local['semanticSlot'],payloadDigest=payload['payloadDigest'])
            started=time.monotonic()
            result=self._node_call('exec_admit',self._envelope['dispatchId'],self._envelope,command)
            # Client has already checked exact wire shape; repeat the authority
            # decision at the journal boundary, never execute a reconcile reply.
            if result.get('action')!='admit' or any(type(result.get(k)) is not type(v) or result.get(k)!=v for k,v in command.items()):
                raise PermissionError('guardian_exec_reconcile_only')
            now,end=result.get('serverNowMs'),result.get('deadlineMs')
            if type(now) is not int or type(end) is not int or not 0<end-now<=2000:raise PermissionError('guardian_exec_deadline')
            send_deadline=min(self._deadline,started+(end-now)/1000-.1,execution_deadline)
            if not self._fence.begin_send(local,{**self._projection,**local},send_deadline):raise PermissionError('guardian_exec_reconcile_only')
            receipt=self._sender.execute(command,payload,send_deadline,execution_deadline)
            if (type(receipt) is not dict or set(receipt)!={'containerId','daemonId','frame','responseDigest'}
                    or receipt['containerId']!=self._container_id or receipt['daemonId']!=command['daemonId']
                    or type(receipt['frame']) is not dict or digest(receipt['frame'])!=receipt['responseDigest']):
                raise ValueError('guardian_exec_response_unknown')
            frame=receipt['frame']
            if type(frame.get('ok')) is not bool:raise ValueError('guardian_exec_response_unknown')
            text=frame.get('text') if frame['ok'] else frame.get('error')
            if type(text) is not str:raise ValueError('guardian_exec_response_unknown')
            self._node_call('exec_report',self._envelope['dispatchId'],self._envelope,command,'finished',receipt['responseDigest'])
            self._fence.finish(command['operationId'],receipt)
            return {'status':'completed','text':text,'callCount':command['sequence'],'frameOk':frame['ok']}
        except BaseException:
            if allocated:
                self._quarantine()
                if command is not None:
                    try:self._node_call('exec_report',self._envelope['dispatchId'],self._envelope,command,'unknown',None)
                    except BaseException:pass
            raise
        finally:self._effect_lock.release()


class AuthorizedGuardianHost:
    def __init__(self,dispatcher,*,data_path,worker_uid,control_path,control_uid,controller_path=None,controller_uid=None):
        if (worker_uid==control_uid or data_path==control_path
                or dispatcher._engine_config.get('worker_uid')!=worker_uid):
            raise ValueError('guardian_roles_invalid')
        self._data=GuardianServer(data_path,worker_uid,dispatcher.data)
        try: self._control=GuardianServer(control_path,control_uid,dispatcher.control)
        except BaseException: self._data.close(); raise
        self._controller=None
        if controller_path is not None or controller_uid is not None:
            try:
                if (type(controller_uid) is not int or controller_uid in (worker_uid,control_uid,os.geteuid(),0)
                        or controller_path in (data_path,control_path,None)):
                    raise ValueError('guardian_roles_invalid')
                self._controller=GuardianServer(controller_path,controller_uid,dispatcher.controller)
            except BaseException:self._data.close();self._control.close();raise
        self._closed=threading.Event()

    def serve(self,shutdown_event=None):
        def loop(server):
            while not self._closed.is_set() and not (shutdown_event is not None and shutdown_event.is_set()):
                try:
                    if server is self._controller:
                        import select
                        if not select.select([server._socket],[],[],.2)[0]:continue
                    server.serve_once(time.monotonic()+(3603 if server is self._controller else 1))
                except GuardianIPCError: pass
        control=threading.Thread(target=loop,args=(self._control,),daemon=True)
        control.start()
        controller=None
        if self._controller is not None:
            controller=threading.Thread(target=loop,args=(self._controller,),daemon=True);controller.start()
        try: loop(self._data)
        finally:
            self.close();control.join(timeout=2)
            if controller is not None:controller.join(timeout=2)

    def close(self):
        self._closed.set(); self._data.close(); self._control.close()
        if self._controller is not None:self._controller.close()


def _private_operator_file(path,uid,*,limit=65536):
    """Read explicit trusted config only; never follow a writable path."""
    candidate=Path(path)
    if not candidate.is_absolute() or str(candidate)!=os.path.normpath(str(candidate)):
        raise ValueError('guardian_config_invalid')
    for parent in candidate.parents:
        info=parent.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid not in (0,uid) or info.st_mode&0o022:
            raise ValueError('guardian_config_invalid')
    fd=os.open(candidate,os.O_RDONLY|os.O_NOFOLLOW)
    try:
        info=os.fstat(fd)
        if (not stat.S_ISREG(info.st_mode) or info.st_uid not in (0,uid) or info.st_nlink!=1
                or info.st_mode&0o077 or not 0<info.st_size<=limit):
            raise ValueError('guardian_config_invalid')
        raw=os.read(fd,limit+1)
        if len(raw)>limit: raise ValueError('guardian_config_invalid')
        return raw
    finally: os.close(fd)


def _validate_engine_ids(engine):
    import re
    if (type(engine.get('owner_id')) is not str or re.fullmatch('[0-9a-f]{64}',engine['owner_id']) is None
            or type(engine.get('daemon_id')) is not str
            or re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}',engine['daemon_id']) is None):
        raise ValueError('guardian_config_invalid')


def load_service_configuration(path):
    """Validate deployment-supplied config/custody without network or mutation."""
    if os.name!='posix' or not hasattr(os,'geteuid') or os.geteuid()==0:
        raise ValueError('guardian_linux_dedicated_uid_required')
    from a1_node_grant_client import strict_json
    from a1_guardian_ipc import _directory
    uid=os.geteuid()
    value=strict_json(_private_operator_file(path,uid))
    if type(value) is not dict or set(value)!={'schema','service','journal_path','engine','principal','ipc'} or type(value['schema']) is not int or value['schema']!=1:
        raise ValueError('guardian_config_invalid')
    service=value['service']; engine=value['engine']; ipc=value['ipc']; principal=value['principal']
    if type(service) is not dict or set(service)!={'node_origin','guardian_uid','credential_file','timeout_seconds'}:
        raise ValueError('guardian_config_invalid')
    if type(service['guardian_uid']) is not int or service['guardian_uid']!=uid:
        raise ValueError('guardian_roles_invalid')
    config=GuardianServiceConfig(**{**service,'credential_file':Path(service['credential_file'])})
    if type(config.timeout_seconds) not in (int,float) or not 0<config.timeout_seconds<=2:
        raise ValueError('guardian_config_invalid')
    # This validates private credential custody, but makes zero HTTP calls.
    GuardianNodeClient.from_service_config(config)
    expected_engine={'docker_cli','docker_socket','daemon_socket_uid','daemon_id','owner_id','worker_uid','approved_images','scientific_data_root'}
    if type(engine) is not dict or set(engine)!=expected_engine:
        raise ValueError('guardian_config_invalid')
    base_ipc={'data_path','worker_uid','control_path','control_uid'}
    if type(ipc) is not dict or set(ipc) not in (base_ipc,base_ipc|{'controller_path','controller_uid'}):
        raise ValueError('guardian_config_invalid')
    roles=[uid,ipc['worker_uid'],ipc['control_uid']]
    if any(type(v) is not int or v<1 for v in roles) or len(set(roles))!=3 or engine['worker_uid']!=ipc['worker_uid']:
        raise ValueError('guardian_roles_invalid')
    if 'controller_uid' in ipc and (type(ipc['controller_uid']) is not int or ipc['controller_uid']<1 or ipc['controller_uid'] in roles):
        raise ValueError('guardian_roles_invalid')
    if type(engine['daemon_socket_uid']) is not int or engine['daemon_socket_uid']<0:
        raise ValueError('guardian_config_invalid')
    import re
    _validate_engine_ids(engine)
    if (type(engine['approved_images']) is not list or not 1<=len(engine['approved_images'])<=16
            or any(type(image) is not str or re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._:/-]{0,240}@sha256:[0-9a-f]{64}',image) is None for image in engine['approved_images'])):
        raise ValueError('guardian_config_invalid')
    for key in ('docker_cli','docker_socket','scientific_data_root'):
        if type(engine[key]) is not str or not os.path.isabs(engine[key]): raise ValueError('guardian_config_invalid')
    # Derived solely from the private operator configuration, never RPC input.
    engine={**engine,'daemon_forbidden_uids':[ipc['worker_uid'],ipc['control_uid']]}
    if 'controller_uid' in ipc:engine['daemon_forbidden_uids'].append(ipc['controller_uid'])
    validate_daemon_role_isolation(engine)
    expected_principal={'instance','deploymentId','signerId','outcomeKid','outcomeKeyFingerprint'}
    if (type(principal) is not dict or set(principal)!=expected_principal
            or any(type(v) is not str or not 1<=len(v)<=256 for v in principal.values())
            or re.fullmatch('[0-9a-f]{64}',principal['outcomeKeyFingerprint']) is None):
        raise ValueError('guardian_config_invalid')
    for key in ('data_path','control_path'):
        _directory(ipc[key],uid)
        if os.path.lexists(ipc[key]): raise ValueError('guardian_socket_already_exists')
    if ipc['data_path']==ipc['control_path']: raise ValueError('guardian_roles_invalid')
    if 'controller_path' in ipc:
        _directory(ipc['controller_path'],uid)
        if ipc['controller_path'] in (ipc['data_path'],ipc['control_path']) or os.path.lexists(ipc['controller_path']):
            raise ValueError('guardian_roles_invalid')
    path=Path(value['journal_path'])
    _directory(str(path),uid)
    info=path.parent.stat()
    if info.st_uid!=uid or info.st_mode&0o077: raise ValueError('guardian_private_storage_required')
    if path.exists() or path.is_symlink():
        info=path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_uid!=uid or info.st_mode&0o077 or info.st_nlink!=1:
            raise ValueError('guardian_storage_invalid')
    return {'service_config':config,'journal_path':str(path),'engine_config':engine,'expected_principal':principal},ipc


def main(argv=None):
    parser=argparse.ArgumentParser(description='Run the independently provisioned A1 guardian service')
    parser.add_argument('--config',required=True,help='absolute private operator configuration file')
    parser.add_argument('--check-config',action='store_true',help='validate only; no sockets, journal creation, Node call or Docker operation')
    parser.add_argument('--controller-capability-fd',type=int,help='exclusive inherited write pipe; never a pathname or stdout')
    args=parser.parse_args(argv)
    host=None; dispatcher=None
    shutdown=threading.Event()
    old_handlers={}
    try:
        kwargs,ipc=load_service_configuration(args.config)
        if args.check_config:
            print(json.dumps({'event':'guardian_config_valid','networkCalls':0,'productionAcceptance':False}),flush=True)
            return 0
        dispatcher=AuthorizedGuardianDispatcher(**kwargs)
        host=AuthorizedGuardianHost(dispatcher,**ipc)
        if 'controller_path' in ipc:
            import select,struct
            fd=args.controller_capability_fd
            if type(fd) is not int or fd<3 or not stat.S_ISFIFO(os.fstat(fd).st_mode):
                raise ValueError('guardian_private_capability_required')
            raw=json.dumps({'socketPath':ipc['controller_path'],'serverUid':os.geteuid(),
                            'capability':dispatcher._controller_capability},separators=(',',':')).encode()
            if len(raw)>4000 or not select.select([],[fd],[],.5)[1]:raise ValueError('guardian_private_capability_unavailable')
            try:
                if os.write(fd,struct.pack('!I',len(raw))+raw)!=4+len(raw):raise ValueError('guardian_private_capability_unavailable')
            finally:os.close(fd)
        elif args.controller_capability_fd is not None:raise ValueError('guardian_controller_unconfigured')
        for name in (signal.SIGINT,signal.SIGTERM):
            old_handlers[name]=signal.getsignal(name)
            signal.signal(name,lambda *_:shutdown.set())
        print(json.dumps({'event':'guardian_ready','pid':os.getpid(),'productionAcceptance':False}),flush=True)
        def _wait_for_holder_rotation():
            rotation=getattr(dispatcher,'_rotation_requested',None)
            if rotation is None:return
            rotation.wait();shutdown.set()
        threading.Thread(target=_wait_for_holder_rotation,daemon=True).start()
        host.serve(shutdown)
        return 0
    except Exception:
        # Never echo exception messages, config, endpoint or credential contents.
        print('{"event":"guardian_startup_or_runtime_refused"}',file=sys.stderr,flush=True)
        return 78
    finally:
        if host is not None: host.close()
        if dispatcher is not None:
            try:
                result=dispatcher.shutdown()
                print(json.dumps({'event':'guardian_shutdown','deny':result['status'],'cleanup':'unknown'}),flush=True)
            except Exception:
                print('{"event":"guardian_shutdown_unknown","cleanup":"unknown"}',file=sys.stderr,flush=True)
        for name,handler in old_handlers.items(): signal.signal(name,handler)


if __name__=='__main__':
    raise SystemExit(main())
