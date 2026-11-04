#!/usr/bin/python3
"""A1 controller (persistent exec driver) — M2 skeleton.

Runs as uid 2104 (a1-controller) next to a1-guardian. Watches the node's
dispatch bindings for a *new* holder, waits until the holder confirms its
container start, drives one exec frame through the controller socket, records
the frame outcome, then closes its own holder.

Waiting for A1StartedEffect is deliberate: exec before `running` only adds
effect-lock contention to the create/start permit window, which is ≤2 s.

Not yet the model loop: the source is a fixed probe. M3 replaces SOURCE with
the approved plan's model output; everything below it (gating, budget,
retries, finish) stays the same.
"""
import base64
import json
import os
import signal
import sqlite3
import struct
import sys
import time

sys.path.insert(0, '/opt/a1-guardian')
from a1_guardian_ipc import call  # noqa: E402

DB = 'file:/opt/biogenius/app/prisma/dev.db?mode=ro'
CAPABILITY = '/run/a1-guardian/controller-capability.json'
SOURCE = b'print(41+59)\n'
MAX_RUNTIME_MS = 5000
POLL_SECONDS = 0.5
START_WAIT_SECONDS = 30
EXEC_WAIT_SECONDS = 45
TRANSIENT = ('guardian_failure', 'guardian_exec_not_running', 'guardian_effect_busy',
             'guardian_exec_session_unavailable', 'guardian_exec_not_started',
             'guardian_exec_reconcile_only')


def log(event, **fields):
    print(json.dumps({'event': event, **fields}), flush=True)


def read_capability():
    raw = open(CAPABILITY, 'rb').read()
    if len(raw) < 4:
        raise ValueError('capability_truncated')
    size = struct.unpack('!I', raw[:4])[0]
    if size != len(raw) - 4:
        raise ValueError('capability_frame_invalid')
    document = json.loads(raw[4:].decode('utf-8'))
    for key in ('capability', 'socketPath', 'serverUid'):
        if key not in document:
            raise ValueError('capability_field_missing')
    return document


def query(sql, args=()):
    db = sqlite3.connect(DB, uri=True, timeout=2)
    try:
        return db.execute(sql, args).fetchall()
    finally:
        db.close()


def high_water():
    row = query('SELECT COALESCE(MAX(rowid),0) FROM RuntimeExecutionOutcomeDispatchBinding')
    return int(row[0][0])


def new_bindings(after_rowid):
    return query('SELECT rowid, runId, revision, requestDigest, dispatchId '
                 'FROM RuntimeExecutionOutcomeDispatchBinding WHERE rowid>? ORDER BY rowid', (after_rowid,))


def started(dispatch_id):
    rows = query('SELECT 1 FROM A1StartedEffect WHERE dispatchId=?', (dispatch_id,))
    return bool(rows)


def drive(run_id, revision, digest, dispatch_id):
    """Wait for the holder's started effect, then drive the frame."""
    wait_until = time.monotonic() + START_WAIT_SECONDS
    while time.monotonic() < wait_until:
        try:
            if started(dispatch_id):
                break
        except Exception as error:
            log('db_error', error=type(error).__name__)
        time.sleep(POLL_SECONDS)
    else:
        log('start_timeout', runId=run_id, dispatchId=dispatch_id)
        return False
    capability = read_capability()
    deadline = time.monotonic() + EXEC_WAIT_SECONDS
    while time.monotonic() < deadline:
        params = {'capability': capability['capability'], 'runId': run_id, 'revision': revision,
                  'requestDigest': digest, 'language': 'python',
                  'sourceBase64': base64.b64encode(SOURCE).decode('ascii'),
                  'maxRuntimeMs': MAX_RUNTIME_MS}
        try:
            reply = call(capability['socketPath'], {'id': 'a1-controller', 'method': 'execute', 'params': params},
                         time.monotonic() + 6, server_uid=int(capability['serverUid']))
        except Exception as error:
            log('exec_retry', runId=run_id, error=type(error).__name__)
            time.sleep(POLL_SECONDS)
            continue
        if reply.get('ok') is True:
            log('exec_ok', runId=run_id, result=reply.get('result'))
            return True
        error = str(reply.get('error'))
        if error in TRANSIENT:
            time.sleep(POLL_SECONDS)
            continue
        log('exec_refused', runId=run_id, error=error)
        return False
    log('exec_timeout', runId=run_id)
    return False


def finish(run_id, revision, digest):
    capability = read_capability()
    params = {'capability': capability['capability'], 'runId': run_id, 'revision': revision,
              'requestDigest': digest}
    try:
        reply = call(capability['socketPath'], {'id': 'a1-controller-finish', 'method': 'finish', 'params': params},
                     time.monotonic() + 10, server_uid=int(capability['serverUid']))
        result = reply.get('result')
        log('finished', runId=run_id,
            status=result.get('status') if isinstance(result, dict) else reply.get('error'))
    except Exception as error:
        log('finish_failed', runId=run_id, error=type(error).__name__)


def main():
    stopping = {'flag': False}

    def stop(_signum, _frame):
        stopping['flag'] = True

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    high = high_water()
    log('controller_ready', pid=os.getpid(), highWater=high)
    while not stopping['flag']:
        try:
            rows = new_bindings(high)
        except Exception as error:
            log('db_error', error=type(error).__name__)
            time.sleep(1)
            continue
        for rowid, run_id, revision, digest, dispatch_id in rows:
            high = max(high, int(rowid))
            log('dispatch_seen', runId=run_id, revision=revision, dispatchId=dispatch_id)
            if drive(run_id, revision, digest, dispatch_id):
                finish(run_id, revision, digest)
        time.sleep(POLL_SECONDS)


if __name__ == '__main__':
    main()
