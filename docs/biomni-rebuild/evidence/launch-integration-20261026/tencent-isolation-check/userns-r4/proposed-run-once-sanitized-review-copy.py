"""One remote entrypoint with bounded finally cleanup for the exact check."""
import ast, hashlib, importlib.util, json, os, pathlib, signal, stat, subprocess, sys, time

NAME='biogenius-isolation-check-c0465ef9'
UNIT=NAME+'.service'
UNIT_CGROUP='/system.slice/'+UNIT
MACHINE='REDACTED_MACHINE_ID_DIGEST'
UNIT_HASH='1e6f92dc0978a4ed24f9163200dcf9384f6485894f160e87b901933e75c3546b'
RUNNER=pathlib.Path('/opt')/(NAME+'-userns-runner-r4')
PYTHON='/usr/bin/python3'
KILL_SIGNAL=getattr(signal,'SIGKILL',9)
START_PREFIX=chr(10).join(['#' + '!/bin/sh','set -eu','export PYTHONDONTWRITEBYTECODE=1',"/usr/bin/python3 -I -B - <<'PY'"])+chr(10)
START_SUFFIX=chr(10)+'PY'+chr(10)
FILES={
    'orchestration.py':'540eef3e8bbe733e0cc472b346b33fa48ff1e1c5175e1ff814c244d614e69aa6',
    'proposed-load-profile.py':'c0eb61fcdaaec3881b793ae7f43df95e5adb55fc8e722f30cb75ae40f449cf5b',
    'proposed-start-profile.sh':'272dea9a1544590118a3b6eff99d6e1bf92789bf004ee371e0a3d910142c3165',
    'proposed-unload-profile.py':'fc52a20cb2c9fb9f9557ea6aa01955ebd00e01506846e4e12606fbe6b7ca702f',
}
class StepFailure(RuntimeError): pass
class Interrupted(RuntimeError): pass
start_phase_entered=False

def on_term(signum,frame):
    raise Interrupted('termination_signal')
def verify_file(name,expected):
    path=RUNNER/name
    info=path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid!=0 or info.st_gid!=0 or info.st_nlink!=1 or stat.S_IMODE(info.st_mode)!=0o640:
        raise StepFailure('runner_file_permissions_mismatch')
    if hashlib.sha256(path.read_bytes()).hexdigest()!=expected:
        raise StepFailure('runner_file_hash_mismatch')
    return path
def extract_start_program(path):
    text=path.read_text(encoding='utf-8')
    if not text.startswith(START_PREFIX) or not text.endswith(START_SUFFIX) or text.count(START_SUFFIX)!=1:
        raise StepFailure('start_wrapper_prefix_or_suffix_mismatch')
    program=text[len(START_PREFIX):-len(START_SUFFIX)]
    if not program.strip():
        raise StepFailure('start_program_empty')
    try: ast.parse(program,filename='approved-start-profile.py')
    except SyntaxError as exc: raise StepFailure('start_program_syntax_invalid') from exc
    return program
def start_arguments(path):
    return [PYTHON,'-I','-B','-c',extract_start_program(path)]
def terminate_owned_group(process):
    try:
        os.killpg(process.pid,KILL_SIGNAL)
    except ProcessLookupError:
        pass
    try:
        process.communicate(timeout=10)
    except subprocess.TimeoutExpired as exc:
        raise StepFailure('owned_child_group_wait_failed') from exc
def command(name,args,timeout):
    process=subprocess.Popen(args,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,
                             shell=False,start_new_session=True)
    try:
        stdout,stderr=process.communicate(timeout=timeout)
    except subprocess.TimeoutExpired as exc:
        terminate_owned_group(process)
        raise StepFailure(name+'_timeout') from exc
    except BaseException:
        terminate_owned_group(process)
        raise
    if stdout: print(stdout,end='',flush=True)
    if stderr: print(name+'_stderr='+stderr[-2048:],file=sys.stderr,flush=True)
    if process.returncode!=0:
        terminate_owned_group(process)
        raise StepFailure(name+'_exit_'+str(process.returncode))
    return stdout
def show(timeout=8):
    output=command('systemctl_show',['/bin/systemctl','show','--all',UNIT,'-p','ActiveState','-p','MainPID','-p','ControlGroup'],timeout)
    return dict(line.split('=',1) for line in output.splitlines() if '=' in line)
def target_cgroup_empty(values):
    cg=values.get('ControlGroup')
    if cg not in ('',UNIT_CGROUP):
        return False
    path=pathlib.Path('/sys/fs/cgroup/system.slice')/UNIT
    if not path.exists():
        return True
    info=path.lstat()
    if not stat.S_ISDIR(info.st_mode) or stat.S_ISLNK(info.st_mode):
        return False
    events=path/'cgroup.events'
    procs=path/'cgroup.procs'
    if not events.is_file() or not procs.is_file():
        return False
    populated=[line.split()[1] for line in events.read_text().splitlines() if line.startswith('populated ')]
    return populated==['0'] and not procs.read_text().strip()
def stopped(values):
    return (values.get('ActiveState') in ('inactive','failed')
            and values.get('MainPID')=='0'
            and 'ControlGroup' in values
            and target_cgroup_empty(values))
def stop_target():
    deadline=time.monotonic()+45
    unit_path=pathlib.Path('/etc/systemd/system')/UNIT
    if hashlib.sha256(unit_path.read_bytes()).hexdigest()!=UNIT_HASH:
        raise StepFailure('unit_hash_changed_refuse_stop')
    values=show(min(8,max(1,deadline-time.monotonic())))
    if not stopped(values):
        command('systemctl_stop',['/bin/systemctl','stop',UNIT],min(20,max(1,deadline-time.monotonic())))
    while time.monotonic()<deadline:
        values=show(min(6,max(1,deadline-time.monotonic())))
        if stopped(values):
            print(json.dumps({'cleanup':'target_unit_stopped','activeState':values['ActiveState'],
                              'mainPid':'0','controlGroup':values['ControlGroup'],
                              'cgroupPopulated':False}),flush=True)
            return
        time.sleep(min(1,max(0,deadline-time.monotonic())))
    raise StepFailure('target_unit_stop_not_verified')
def main():
    global start_phase_entered
    signal.signal(signal.SIGTERM,on_term)
    signal.signal(signal.SIGHUP,on_term)
    signal.signal(signal.SIGINT,on_term)
    opt=pathlib.Path('/opt').lstat()
    if not stat.S_ISDIR(opt.st_mode) or opt.st_uid!=0 or opt.st_gid!=0 or opt.st_mode&0o022:
        raise StepFailure('opt_parent_permissions_mismatch')
    info=RUNNER.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid!=0 or info.st_gid!=0 or stat.S_IMODE(info.st_mode)!=0o750:
        raise StepFailure('runner_directory_permissions_mismatch')
    if hashlib.sha256(pathlib.Path('/etc/machine-id').read_text().strip().encode()).hexdigest()!=MACHINE:
        raise StepFailure('target_host_identity_mismatch')
    expected_names=set(FILES)|{'proposed-run-once.py'}
    if {path.name for path in RUNNER.iterdir()}!=expected_names:
        raise StepFailure('runner_directory_contents_mismatch')
    checked={name:verify_file(name,expected) for name,expected in FILES.items()}
    spec=importlib.util.spec_from_file_location('approved_orchestration',checked['orchestration.py'])
    mod=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    def load():
        command('load_profile',[PYTHON,'-I','-B',str(checked['proposed-load-profile.py'])],35)
    def start():
        global start_phase_entered
        args=start_arguments(checked['proposed-start-profile.sh'])
        start_phase_entered=True
        command('start_and_collect',args,245)
    def stop():
        if not start_phase_entered:
            print(json.dumps({'cleanup':'target_unit_stop_not_needed','startPhaseEntered':False}),flush=True)
            return
        stop_target()
    def unload():
        command('unload_profile',[PYTHON,'-I','-B',str(checked['proposed-unload-profile.py'])],35)
    try:
        mod.run_once(load,start,stop,unload)
    except mod.OneShotFailure as exc:
        print(json.dumps({'status':'one_shot_failed','failedPhase':exc.phase,
                          'primaryErrorType':type(exc.cause).__name__ if exc.cause else None,
                          'cleanupErrors':[{'phase':name,'errorType':type(err).__name__} for name,err in exc.cleanup_errors],
                          'cleanupAttempted':['stop_target','unload_profile'],
                          'unconditionalGuarantee':'not_possible_under_process_kill_host_loss_or_kernel_refusal'},sort_keys=True),file=sys.stderr,flush=True)
        return 2
    print(json.dumps({'status':'one_shot_complete','cleanupAttempted':['stop_target','unload_profile'],
                      'unconditionalGuarantee':'not_possible_under_process_kill_host_loss_or_kernel_refusal'},sort_keys=True),flush=True)
    return 0
if __name__=='__main__':
    try:
        code=main()
    except BaseException as exc:
        print(json.dumps({'status':'runner_failed_before_cleanup_scope','errorType':type(exc).__name__,
                          'cleanupAttempted':False}),file=sys.stderr,flush=True)
        raise SystemExit(2)
    raise SystemExit(code)