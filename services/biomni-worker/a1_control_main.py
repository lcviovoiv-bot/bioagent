"""Trusted one-shot official A1 controller; generated code always leaves it.

Launched only by a1_control_runner, with operator paths over private stdin.
The process has a broker *client* capability, never a provider API key.
"""
from __future__ import annotations

import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from a1_executor import verify_source_lock
from a1_control_adapter import configure_agent_execution, create_broker_llm, A1ControlError
from a1_container_runtime import (
    ContainerExecutionSession,
    ContainerRuntimeError,
    build_spec_from_request,
    container_runtime_enabled,
)
from a1_sandbox_session import A1SandboxSession, SessionConfig, SessionError
from sandbox_backend import SandboxConfig
from model_request_journal import ModelRequestJournal


def build_execution_session(request: dict, budget: dict, *, container_env, sandbox_session_config,
                            container_factory=None):
    """P4' seam: host bwrap/cgroup stays the default, tenant container optional.

    The frozen host path is untouched. When ``BIOMNI_A1_CONTAINER_RUNTIME=1``
    the same generated-code calls are served by one persistent tenant container
    whose boundary is the container itself (no bubblewrap inside it).
    """
    if not container_runtime_enabled(container_env):
        if sandbox_session_config is None:
            raise A1ControlError('a1_sandbox_config_unavailable')
        return A1SandboxSession(sandbox_session_config, budget, request['runId'])
    # A read-only data lake plus /work tmpfs cannot carry sealed inputs or a
    # separate R runtime; refuse rather than silently drop approved capabilities.
    if request.get('approvedInputs'):
        raise A1ControlError('a1_container_approved_inputs_unsupported')
    if request.get('rscript') is not None:
        raise A1ControlError('a1_container_r_unsupported')
    spec = build_spec_from_request(request, budget, request.get('timeoutSeconds'),
                                   env=container_env)
    factory = container_factory or (
        lambda tenant_spec: ContainerExecutionSession(tenant_spec, budget, request['runId'],
                                                      env=container_env))
    return factory(spec)


def execute(request: dict) -> dict:
    if request.get('executionProtocol')=='guardian-v2':
        # Never fall through into legacy create_broker_llm/provider routing.
        # The execution callback proxy is wired below, but a real v2 model
        # reservation/admission bridge is a separate required capability.
        raise A1ControlError('guardian_model_admission_required')
    if request.get('executionProtocol') not in (None,'legacy'):
        raise A1ControlError('a1_execution_protocol_invalid')
    # Capture the operator container switch before the controller scrubs its
    # environment; the frozen host path never reads it again.
    container_env = dict(os.environ)
    use_container = container_runtime_enabled(container_env)
    # Paths here come from the trusted runner, never plan.params host paths.
    source = Path(request['sourceRoot'])
    runtime = Path(request['runtimeRoot'])
    work = Path(request['stateDir'])
    goal, budget = request['goal'], request['budget']
    if not isinstance(goal, str) or not 1 <= len(goal) <= 10_000:
        raise A1ControlError('approved_plan_prompt_missing')
    if any(work.iterdir()):
        raise A1ControlError('a1_control_state_not_empty')
    os.chdir(work)
    # Never allow upstream .env auto-loading from a service checkout or HOME.
    os.environ.clear()
    os.environ.update({'PATH': '/usr/bin:/bin', 'LANG': 'C.UTF-8', 'LC_ALL': 'C.UTF-8',
                       'PYTHONDONTWRITEBYTECODE': '1', 'OPENBLAS_NUM_THREADS': '1'})
    verify_source_lock(source)
    # The host bwrap/cgroup configuration is required only on the frozen path.
    base = None
    if not use_container:
        base = SandboxConfig(cgroup_root=Path(request['cgroupRoot']), source_root=source,
                             python_executable=Path(request['pythonExecutable']), runtime_root=runtime,
                             max_pids=request.get('maxPids', 32), timeout_seconds=request['timeoutSeconds'],
                             bwrap_executable=Path(request['bwrapExecutable']) if request.get('bwrapExecutable') else None)
    raw_inputs = request.get('approvedInputs', {})
    if not isinstance(raw_inputs, dict) or len(raw_inputs) > 12:
        raise A1ControlError('a1_input_config_invalid')
    approved_inputs = {}
    for alias, entry in raw_inputs.items():
        if (not isinstance(alias, str) or not isinstance(entry, list) or len(entry) != 2
                or not isinstance(entry[0], str) or not isinstance(entry[1], str)):
            raise A1ControlError('a1_input_config_invalid')
        approved_inputs[alias] = (Path(entry[0]), entry[1])
    raw_rscript = request.get('rscript')
    raw_rroot = request.get('rRuntimeRoot')
    if (raw_rscript is None) != (raw_rroot is None):
        raise A1ControlError('a1_r_runtime_configuration_invalid')
    rscript = Path(raw_rscript) if raw_rscript is not None else None
    r_runtime_root = Path(raw_rroot) if raw_rroot is not None else None
    if ((rscript is not None and not rscript.is_absolute()) or
            (r_runtime_root is not None and not r_runtime_root.is_absolute())):
        raise A1ControlError('a1_r_runtime_configuration_invalid')
    config = None
    if not use_container:
        config = SessionConfig(base, Path(__file__).with_name('SOURCE.lock.json'),
                               approved_inputs=approved_inputs, rscript=rscript, r_runtime_root=r_runtime_root,
                               session_wall_seconds=request['timeoutSeconds'], preserve_r_prefix=r_runtime_root is not None)
    # Source package is loaded only from the fully verified immutable tree.
    spec = importlib.util.spec_from_file_location('biomni', source / 'biomni/__init__.py',
                                                  submodule_search_locations=[str(source / 'biomni')])
    package = importlib.util.module_from_spec(spec)
    sys.modules['biomni'] = package
    spec.loader.exec_module(package)
    import biomni.agent.a1 as module
    from a1_control_adapter import load_broker_client_config
    broker_config = load_broker_client_config(Path(request['brokerClientConfig']))
    journal = ModelRequestJournal(work / 'model-requests', request['runId'], request['revision'],
                                  broker_config.base_url.rstrip('/') + '/chat/completions')
    with create_broker_llm(Path(request['brokerClientConfig']), journal=journal) as llm:
        module.get_llm = lambda *args, **kwargs: llm
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            # Explicit placeholder is not a provider key or broker token. Model
            # factory above holds the sole broker client, and bypasses provider env.
            agent = module.A1(path=str(work / 'agent'), llm='broker-controlled', source='Custom',
                              api_key='BROKER_CLIENT_ONLY', base_url='http://127.0.0.1',
                              use_tool_retriever=False, expected_data_lake_files=[], commercial_mode=True,
                              timeout_seconds=request['timeoutSeconds'])
        session = build_execution_session(request, budget, container_env=container_env,
                                          sandbox_session_config=config)
        try:
            counter = configure_agent_execution(agent, session, budget['maxToolCalls'])
            # This mode is bounded to the approved source tools, not every upstream
            # catalog entry. Arbitrary code remains isolated, with no network/data
            # mounts. A general catalog/input/artifact mode needs separate approval.
            allowed = set(request.get('approvedTools', []))
            if not allowed <= {'find_restriction_sites', 'pcr_simple'}:
                raise A1ControlError('a1_approved_tools_invalid')
            agent.module2api = {name: [tool for tool in tools if tool.get('name') in allowed]
                                for name, tools in agent.module2api.items()}
            agent.module2api = {name: tools for name, tools in agent.module2api.items() if tools}
            # The acceptance runtime does not contain the upstream project's whole
            # software/data lake. Do not advertise unavailable libraries or inject
            # an unbounded global know-how catalog into a bounded broker request.
            agent.library_content_dict = {name: value for name, value in agent.library_content_dict.items()
                                          if name.lower() in {'biopython', 'numpy'}}
            agent.know_how_loader.documents = {}
            from biomni.tool.tool_registry import ToolRegistry
            agent.tool_registry = ToolRegistry(agent.module2api)
            # __init__ already built a graph using the original catalog. Rebuild
            # it after applying the approved catalog, before any model invocation.
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                agent.configure()
            input_hint = ''.join(f"\nApproved read-only input: /inputs/{alias} (sha256 {digest})" for alias, (_path, digest) in sorted(approved_inputs.items()))
            r_hint = ('\nAn operator-provisioned R runtime is available as BIOMNI_RSCRIPT. Only its preinstalled packages are available. '
                      'Do not install packages or attempt network access.' if rscript is not None else '\nR execution is unavailable in this session.')
            output_files = request.get('outputFiles', [])
            if not isinstance(output_files, list) or len(output_files) > 16:
                raise A1ControlError('a1_output_manifest_invalid')
            from a1_sandbox_session import _validated_artifact_names
            try:
                output_files = _validated_artifact_names(output_files) if output_files else []
            except SessionError:
                raise A1ControlError('a1_output_manifest_invalid') from None
            output_hint = ('\nCreate each approved output artifact in /work with exactly these filenames: '
                           + json.dumps(output_files, ensure_ascii=False) + '. Do not claim an artifact exists unless it was written there.') if output_files else ''
            bounded_goal = goal + input_hint + output_hint + r_hint + '\nExecution environment: code runs only in an isolated /work directory. Approved inputs, if listed above, are sealed read-only under /inputs. No network, host home or credentials. Do not invent input files. Return the observed result; use at least one execution block when computation is requested.'
            # Never echo model text, generated code or agent diagnostics into the
            # trusted runner's result channel. Only the final JSON below is emitted.
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                _logs, answer = agent.go(bounded_goal)
            text = answer if isinstance(answer, str) else str(answer)
            if len(text.encode('utf-8')) > 500_000:
                raise A1ControlError('a1_result_too_large')
            calls = counter.calls_used
            export_dir = work / 'exports'
            if output_files:
                export_dir.mkdir(mode=0o700)
                os.chmod(export_dir, 0o700)
            exported = session.export_artifacts(output_files, export_dir) if output_files else {'artifacts': []}
            artifacts = [{key: item[key] for key in ('name', 'mime', 'size', 'sha256', 'path')} for item in exported['artifacts']]
        finally:
            # A failed proof propagates, so no final result can precede cleanup.
            session.close()
    return {'text': text, 'toolCalls': calls, 'artifacts': artifacts,
            'scope': 'broker-controlled-a1-approved-inputs-artifact-export' if request.get('scientificEnabled') is True else 'broker-controlled-a1-no-input-mounts-no-artifact-export'}


def decide_authorized_dispatch(request: dict) -> dict:
    """Mount plan-bound inputs at /inputs, or refuse.

    Loopback preprod only. A missing plane, unbound input, or sandbox that did
    not report /inputs is a refusal. This path never calls a model broker.
    """
    from a1_authorized_data_plane import PROTOCOL, dispatch_or_refuse, AuthorizedDataPlaneError
    if request.get("executionProtocol") != PROTOCOL:
        raise A1ControlError("authorized_dispatch_unavailable")
    try:
        result = dispatch_or_refuse(request)
    except AuthorizedDataPlaneError as error:
        raise A1ControlError(error.code) from None
    mounted = result.get("inputsMounted") if isinstance(result, dict) else None
    text = str(result.get("text", "")) if isinstance(result, dict) else ""
    mounted_ok = (isinstance(mounted, list) and bool(mounted)
                  and all(isinstance(item, str) and item.startswith("/inputs/") for item in mounted))
    if (result.get("status") != "completed" or "/inputs/" not in text or not mounted_ok):
        # Shape-only refusal notice: the caller only ever sees the generic
        # "unavailable" code, which cannot tell a sandbox that never mounted the
        # inputs from a run whose answer simply omitted the mount path. Never the
        # model's text — lengths and booleans only.
        print("a1_authorized_dispatch_refused", json.dumps({
            "status": result.get("status") if isinstance(result, dict) else type(result).__name__,
            "textBytes": len(text.encode("utf-8")),
            "mentionsInputs": "/inputs/" in text,
            "mountedCount": len(mounted) if isinstance(mounted, list) else None,
            "mountedOk": mounted_ok,
            "resultKeys": sorted(result)[:12] if isinstance(result, dict) else [],
        }, ensure_ascii=False), file=sys.stderr, flush=True)
        raise A1ControlError("authorized_dispatch_unavailable")
    return result


def configure_guardian_controller_agent(agent,request):
    """Actual upstream callback wiring for the v2 trusted controller launcher.

    No endpoint or bearer is taken from ordinary RPC JSON. The supervisor hands
    this controller an exclusive inherited FD carrying only its private IPC cap.
    Model orchestration must not call this through the legacy broker branch.
    """
    if request.get('executionProtocol')!='guardian-v2':raise A1ControlError('a1_execution_protocol_invalid')
    from a1_guardian_execution_session import GuardianExecutionSession
    session=GuardianExecutionSession.from_private_fd(request['guardianSessionFd'],run_id=request['runId'],
        revision=request['revision'],request_digest=request['requestDigest'])
    counter=configure_agent_execution(agent,session,request['budget']['maxToolCalls'],protocol='guardian-v2')
    return session,counter


def main() -> int:
    try:
        raw = sys.stdin.buffer.read(1_048_577)
        if len(raw) > 1_048_576:
            raise A1ControlError('a1_control_request_invalid')
        result = execute(json.loads(raw))
        print('BIOMNI_RESULT:' + json.dumps(result, ensure_ascii=False, separators=(',', ':')))
        return 0
    except (A1ControlError, SessionError, ContainerRuntimeError) as error:
        print('A1_CONTROL_ERROR:' + error.code, file=sys.stderr)
        return 2
    except BaseException as error:
        print('A1_CONTROL_ERROR:a1_control_failed', file=sys.stderr)
        # Type and source location are sufficient for startup diagnostics;
        # exception messages/provider bodies may contain credentials or input.
        import traceback
        frames = traceback.extract_tb(error.__traceback__)
        location = Path(frames[-1].filename).name + ':' + str(frames[-1].lineno) if frames else 'unknown'
        print('A1_CONTROL_FAILURE_TYPE:' + type(error).__name__ + ':' + location, file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
