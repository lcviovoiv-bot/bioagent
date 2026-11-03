"""CLI wiring checks; real Linux UID/socket acceptance remains separate."""
import contextlib
import io
from pathlib import Path
import sys
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
import a1_guardian_launcher as launcher


class LauncherCLITests(unittest.TestCase):
    def capture(self,args):
        out,err=io.StringIO(),io.StringIO()
        with contextlib.redirect_stdout(out),contextlib.redirect_stderr(err):
            result=launcher.main(args)
        return result,out.getvalue(),err.getvalue()

    def test_check_config_does_not_construct_service_or_sender(self):
        with patch.object(launcher,'load_service_configuration',return_value=({},{})),patch.object(launcher,'AuthorizedGuardianDispatcher') as dispatcher,patch.object(launcher,'AuthorizedGuardianHost') as host:
            code,out,err=self.capture(['--config','/operator/config.json','--check-config'])
        self.assertEqual(code,0);self.assertIn('guardian_config_valid',out);self.assertEqual(err,'')
        dispatcher.assert_not_called();host.assert_not_called()

    def test_real_service_path_constructs_host_serves_then_durably_denies(self):
        events=[]
        class Dispatcher:
            def __init__(self,**kw): events.append('dispatcher')
            def shutdown(self): events.append('deny');return {'status':'deny_committed'}
        class Host:
            def __init__(self,dispatcher,**kw): events.append('host')
            def serve(self,event): self.event=event;events.append('serve');event.set()
            def close(self):events.append('close')
        with patch.object(launcher,'load_service_configuration',return_value=({},{})),patch.object(launcher,'AuthorizedGuardianDispatcher',Dispatcher),patch.object(launcher,'AuthorizedGuardianHost',Host):
            code,out,err=self.capture(['--config','/operator/config.json'])
        self.assertEqual(code,0);self.assertEqual(events,['dispatcher','host','serve','close','deny'])
        self.assertIn('guardian_ready',out);self.assertIn('"cleanup": "unknown"',out);self.assertEqual(err,'')

    def test_config_errors_never_echo_secret_exception_text(self):
        with patch.object(launcher,'load_service_configuration',side_effect=ValueError('SECRET_SENTINEL')):
            code,out,err=self.capture(['--config','/operator/config.json'])
        self.assertEqual(code,78);self.assertEqual(out,'');self.assertNotIn('SECRET_SENTINEL',err)
        self.assertIn('guardian_startup_or_runtime_refused',err)

    def test_signal_shutdown_has_no_queued_sdk_wait_in_handler(self):
        installed={};events=[]
        class Dispatcher:
            def __init__(self,**kw):pass
            def shutdown(self):events.append('deny');return {'status':'stop_pending'}
        class Host:
            def __init__(self,*args,**kw):pass
            def serve(self,event):
                installed[launcher.signal.SIGTERM](None,None)
                self_event=event.is_set();events.append(self_event)
            def close(self):pass
        def register(number,handler):installed[number]=handler
        with patch.object(launcher,'load_service_configuration',return_value=({},{})),patch.object(launcher,'AuthorizedGuardianDispatcher',Dispatcher),patch.object(launcher,'AuthorizedGuardianHost',Host),patch.object(launcher.signal,'signal',side_effect=register):
            code,out,_=self.capture(['--config','/operator/config.json'])
        self.assertEqual(code,0);self.assertEqual(events,[True,'deny']);self.assertIn('stop_pending',out)

    def test_actual_docker_uuid_configuration_preserves_exact_daemon_identity(self):
        from a1_guardian_restricted_engine import RestrictedDockerEngine
        daemon='4ae420d9-e221-42a2-bb27-d55795e61444'
        config={'daemon_id':daemon,'owner_id':'a'*64}
        launcher._validate_engine_ids(config)
        engine=RestrictedDockerEngine.__new__(RestrictedDockerEngine)
        from types import SimpleNamespace
        engine._read_context=lambda:(None,0)
        engine._wire=SimpleNamespace(info=lambda *_:{'ID':daemon,'OSType':'linux','CgroupVersion':'2',
                                'MemoryLimit':True,'SwapLimit':True,'CpuCfsQuota':True,'PidsLimit':True})
        self.assertEqual(engine._daemon(),daemon)
        self.assertEqual(config['daemon_id'],daemon)
        with self.assertRaises(ValueError): launcher._validate_engine_ids({'daemon_id':daemon,'owner_id':daemon})


if __name__=='__main__':unittest.main()
