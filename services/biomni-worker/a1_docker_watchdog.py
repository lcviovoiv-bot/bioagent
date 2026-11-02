"""Unregistered watchdog coordinator; no production authority or Docker adapter.

Callbacks are operator-owned capabilities. `claim_stop` must atomically fence
all future Docker create/start side effects for the exact holder before issuing
its decision; an ordinary lease read, bearer token or local timestamp is NOT
sufficient. The engine must pin an authenticated daemon+storage generation and
revalidate exact identity at deletion. Missing capabilities fail closed. This
module does not issue approval, sign cleanup receipts or settle billing.
"""
from __future__ import annotations
from contextlib import closing
from dataclasses import dataclass
from typing import Any, Protocol
import re
from a1_docker_grant_binding import DockerGrantBinding

_BIND=('runId','revisionId','userId','projectId','approvedContentDigest',
       'dispatchId','executionId','instance','startNonce','epoch','daemonIdentity','imageDigest','owner','containerId')
_HOLDER=('executionId','instance','startNonce','epoch')
_HEX=re.compile(r'[0-9a-f]{64}\Z')

class StopAuthority(Protocol):
    def claim_stop(self,binding:dict[str,Any])->dict[str,Any]:
        """Return exact binding and active/fenced_stop/unknown; MUST be bounded.

        fenced_stop is valid only after a durable irreversible stop transition
        and external fencing of all stale create/start operations. No real
        adapter satisfying this contract is installed by this module.
        """

class PinnedEngine(Protocol):
    def fingerprint(self)->str: ...
    def inspect_exact(self,container_id:str)->dict[str,Any]: ...
    def stop_remove_exact(self,binding:dict[str,Any])->str:
        """Recheck exact identity on pinned daemon; return confirmed or unknown."""

@dataclass(frozen=True)
class WatchdogResult:
    state:str
    docker_removal:str='unknown'
    a1_cleanup_proof:str='unknown'


def run_once(*,store:DockerGrantBinding,run_id:str,revision_id:str,authority:StopAuthority|None,engine:PinnedEngine|None)->WatchdogResult:
    """One bounded-provider cycle; errors preserve unknown and never redispatch.

    This function has no scheduler and is not enabled by an environment flag.
    It cannot enforce timeouts on buggy callbacks; the independent supervisor
    must impose deadlines and reconcile after any interruption. A confirmed rm
    only records a Docker observation in the return value, never A1 cleanup.
    """
    unknown=WatchdogResult('unknown')
    if not isinstance(store,DockerGrantBinding):return unknown
    holder=None
    try:
        with closing(store._connect()) as db:
            row=db.execute('SELECT * FROM docker_grant_binding WHERE runId=? AND revisionId=?',(run_id,revision_id)).fetchone()
        if row is None:return unknown
        binding={key:row[key] for key in _BIND};holder={k:binding[k] for k in _HOLDER}
        if authority is None or engine is None:
            store.quarantine(run_id,revision_id,holder,dispatch_id=binding['dispatchId']);return unknown
        decision=authority.claim_stop(dict(binding))
        if not isinstance(decision,dict) or set(decision)!={'binding','decision'} or decision['binding']!=binding:
            store.quarantine(run_id,revision_id,holder,dispatch_id=binding['dispatchId']);return unknown
        if decision['decision'] not in ('active','fenced_stop'):
            store.quarantine(run_id,revision_id,holder,dispatch_id=binding['dispatchId']);return unknown
        if decision['decision']=='fenced_stop':
            # Stop intent is durable before Docker inspection or side effects.
            store.quarantine(run_id,revision_id,holder,dispatch_id=binding['dispatchId'])
        cid=binding['containerId']
        if not isinstance(cid,str) or not _HEX.fullmatch(cid):
            store.quarantine(run_id,revision_id,holder,dispatch_id=binding['dispatchId']);return unknown
        if engine.fingerprint()!=binding['daemonIdentity']:
            store.quarantine(run_id,revision_id,holder,dispatch_id=binding['dispatchId']);return unknown
        info=engine.inspect_exact(cid)
        if (not isinstance(info,dict) or set(info)!={'containerId','owner','imageDigest','running'}
            or info['containerId']!=cid or info['owner']!=binding['owner']
            or info['imageDigest']!=binding['imageDigest'] or type(info['running']) is not bool):
            store.quarantine(run_id,revision_id,holder,dispatch_id=binding['dispatchId']);return unknown
        if engine.fingerprint()!=binding['daemonIdentity']:
            store.quarantine(run_id,revision_id,holder,dispatch_id=binding['dispatchId']);return unknown
        if decision['decision']=='active':
            # Re-read after external I/O; this is still only a point-in-time
            # observation and cannot authorize dispatch or lease renewal.
            with closing(store._connect()) as db:
                current=db.execute('SELECT * FROM docker_grant_binding WHERE runId=? AND revisionId=?',(run_id,revision_id)).fetchone()
            if (current is None or current['localState']=='quarantined' or not info['running']
                or any(current[k]!=binding[k] for k in _BIND)):
                store.quarantine(run_id,revision_id,holder,dispatch_id=binding['dispatchId']);return unknown
            return WatchdogResult('observed_active')
        if engine.stop_remove_exact(dict(binding))!='confirmed':return unknown
        return WatchdogResult('docker_removed',docker_removal='confirmed')
    except Exception:
        if holder is not None:
            try: store.quarantine(run_id,revision_id,holder,dispatch_id=binding['dispatchId'])
            except Exception: pass
        return unknown
