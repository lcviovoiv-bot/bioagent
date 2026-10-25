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
from a1_sandbox_session import A1SandboxSession, SessionConfig, SessionError
from sandbox_backend import SandboxConfig


def execute(request: dict) -> dict:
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
    base = SandboxConfig(cgroup_root=Path(request['cgroupRoot']), source_root=source,
                         python_executable=Path(request['pythonExecutable']), runtime_root=runtime,
                         max_pids=request.get('maxPids', 32), timeout_seconds=request['timeoutSeconds'],
                         bwrap_executable=Path(request['bwrapExecutable']) if request.get('bwrapExecutable') else None)
    config = SessionConfig(base, Path(__file__).with_name('SOURCE.lock.json'),
                           session_wall_seconds=request['timeoutSeconds'])
    # Source package is loaded only from the fully verified immutable tree.
    spec = importlib.util.spec_from_file_location('biomni', source / 'biomni/__init__.py',
                                                  submodule_search_locations=[str(source / 'biomni')])
    package = importlib.util.module_from_spec(spec)
    sys.modules['biomni'] = package
    spec.loader.exec_module(package)
    import biomni.agent.a1 as module
    llm = create_broker_llm(Path(request['brokerClientConfig']))
    module.get_llm = lambda *args, **kwargs: llm
    with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        # Explicit placeholder is not a provider key or broker token. Model
        # factory above holds the sole broker client, and bypasses provider env.
        agent = module.A1(path=str(work / 'agent'), llm='broker-controlled', source='Custom',
                          api_key='BROKER_CLIENT_ONLY', base_url='http://127.0.0.1',
                          use_tool_retriever=False, expected_data_lake_files=[], commercial_mode=True,
                          timeout_seconds=request['timeoutSeconds'])
    session = A1SandboxSession(config, budget, request['runId'])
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
        bounded_goal = goal + '\nExecution environment: code runs only in an isolated /work directory; no network, host home or credentials. Do not invent input files. Return the observed result; use at least one execution block when computation is requested.'
        # Never echo model text, generated code or agent diagnostics into the
        # trusted runner's result channel. Only the final JSON below is emitted.
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            _logs, answer = agent.go(bounded_goal)
        text = answer if isinstance(answer, str) else str(answer)
        if len(text.encode('utf-8')) > 500_000:
            raise A1ControlError('a1_result_too_large')
        calls = counter.calls_used
    finally:
        # A failed proof propagates, so no final result can precede cleanup.
        session.close()
    return {'text': text, 'toolCalls': calls, 'artifacts': [],
            'scope': 'broker-controlled-a1-no-input-mounts-no-artifact-export'}


def main() -> int:
    try:
        raw = sys.stdin.buffer.read(1_048_577)
        if len(raw) > 1_048_576:
            raise A1ControlError('a1_control_request_invalid')
        result = execute(json.loads(raw))
        print('BIOMNI_RESULT:' + json.dumps(result, ensure_ascii=False, separators=(',', ':')))
        return 0
    except (A1ControlError, SessionError) as error:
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
