"""Two-channel guardian host wiring, not a production launcher.

Worker data requests and watchdog/control requests use separate authenticated
Unix sockets and separate service loops. The hosting process must run the loops
concurrently, impose bounded handler execution, and retain independent restart
supervision. No authority, Docker/provider adapter or OS deployment is provided.
"""
from a1_guardian_ipc import GuardianServer
from a1_guardian_service import BoundGuardianDispatcher


class GuardianHost:
    def __init__(self, *, guardian, binding, data_path, worker_uid, control_path, control_uid, request_validator=None, recovery_context_factory=None):
        if data_path==control_path or type(worker_uid) is not int or type(control_uid) is not int or worker_uid==control_uid:
            raise ValueError('guardian_roles_invalid')
        self._data=None;self._control=None
        dispatcher=BoundGuardianDispatcher(guardian,binding,request_validator=request_validator,recovery_context_factory=recovery_context_factory)
        def data(method,params):
            if method not in ('execute','status'):raise ValueError('guardian_method_invalid')
            return dispatcher(method,params)
        def control(method,params):
            if method not in ('stop','status','recover_result'):raise ValueError('guardian_method_invalid')
            return dispatcher(method,params)
        try:
            self._data=GuardianServer(data_path,worker_uid,data)
            self._control=GuardianServer(control_path,control_uid,control)
        except BaseException:
            self.close();raise
    def serve_data_once(self,deadline):return self._data.serve_once(deadline)
    def serve_control_once(self,deadline):return self._control.serve_once(deadline)
    def close(self):
        for server in (self._data,self._control):
            if server is not None:server.close()
        self._data=self._control=None

