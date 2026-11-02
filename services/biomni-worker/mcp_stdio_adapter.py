"""Fixed local MCP fixture harness, NOT a production adapter or sandbox.

No caller-controlled executable, argv, environment, schema, or server URL is
accepted. The SDK inherits selected OS environment defaults and can read host
files. Its JSON buffering is not a memory isolation boundary. This harness
only tests our small, no-network, no-descendant fixture; it registers no A1 tools
and does not write a run ledger. Never use it to launch arbitrary MCP servers.
"""
from __future__ import annotations

import asyncio
import ctypes
import json
import os
from pathlib import Path
import sys
import tempfile

import anyio
from jsonschema import Draft202012Validator
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

FIXTURE = Path(__file__).resolve().parents[2] / "tests" / "fixtures" / "mcp_stdio_server.py"
CASES = frozenset({"success", "unknown_tool", "bad_arguments", "tool_error", "timeout", "disconnect",
                   "oversized_result", "result_at_limit", "result_over_limit"})
SCHEMA = {"type": "object", "properties": {"value": {"type": "string", "maxLength": 64}},
          "required": ["value"], "additionalProperties": False}


def _pid_exited(pid: int) -> bool:
    if os.name == "nt":
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenProcess.argtypes = [ctypes.c_ulong, ctypes.c_int, ctypes.c_ulong]
        kernel.OpenProcess.restype = ctypes.c_void_p
        kernel.WaitForSingleObject.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
        kernel.CloseHandle.argtypes = [ctypes.c_void_p]
        handle = kernel.OpenProcess(0x00100000, False, pid)  # SYNCHRONIZE only
        if not handle:
            return ctypes.get_last_error() == 87  # ERROR_INVALID_PARAMETER: no PID
        try:
            return kernel.WaitForSingleObject(handle, 0) == 0
        finally:
            kernel.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return False
    except ProcessLookupError:
        return True


async def run_fixture_case(case: str = "success") -> dict:
    """Run one fixed fixture case once. Fault cases are test-only, never retries."""
    if case not in CASES:
        raise ValueError("unsupported fixture case")
    if not FIXTURE.is_file():
        raise RuntimeError("local MCP fixture is not packaged")
    steps: list[str] = []
    status = "transport_failed"
    contents: list[dict] = []
    dispatched = False
    with tempfile.TemporaryDirectory(prefix="biomni-mcp-fixture-") as temp:
        state_file = Path(temp) / "state.json"
        # SDK adds its documented minimal OS defaults even with env={}. It does
        # not receive our full os.environ; -I also ignores PYTHONPATH/user site.
        params = StdioServerParameters(command=sys.executable,
            args=["-I", str(FIXTURE), case, str(state_file)], env={}, cwd=str(FIXTURE.parent))
        with (Path(temp) / "stderr.log").open("w", encoding="utf-8") as stderr:
            try:
                # Trusted fixture has bounded output; stderr is never exposed.
                # Initialization/list also have a deadline, independent of call.
                with anyio.fail_after(20):
                    async with stdio_client(params, errlog=stderr) as (reader, writer):
                        async with ClientSession(reader, writer) as session:
                            await session.initialize()
                            steps.append("initialize")
                            listed = await session.list_tools()
                            steps.append("tools/list")
                            if len(listed.tools) != 1 or listed.tools[0].name != "fixture_echo" or listed.tools[0].inputSchema != SCHEMA:
                                raise RuntimeError("fixture tool schema mismatch")
                            name = "not_allowed" if case == "unknown_tool" else "fixture_echo"
                            arguments = {"value": 42} if case == "bad_arguments" else {"value": "local fixture"}
                            if name != "fixture_echo" or not Draft202012Validator(SCHEMA).is_valid(arguments):
                                status = "client_rejected"
                            else:
                                dispatched = True
                                steps.append("tools/call")
                                try:
                                    with anyio.fail_after(0.5 if case == "timeout" else 5):
                                        result = await session.call_tool(name, arguments)
                                    candidate_contents = [item.model_dump(mode="json") for item in result.content]
                                    # Post-parse result bound, NOT a transport memory limit.
                                    if len(json.dumps(candidate_contents).encode("utf-8")) > 8192:
                                        # The response arrived, but must not escape via the
                                        # error path. This is not an unknown/disconnected call.
                                        status = "result_rejected"
                                    else:
                                        contents = candidate_contents
                                        status = "tool_error" if result.isError else "completed"
                                except TimeoutError:
                                    status = "timeout_unknown"
            except Exception:
                # No server stderr, arbitrary error text, or environment values.
                status = "disconnected_unknown" if dispatched else "transport_failed"
        state = json.loads(state_file.read_text()) if state_file.is_file() else {}
        pid = state.get("pid")
        exited = False
        if isinstance(pid, int) and pid > 0:
            for _ in range(30):
                if _pid_exited(pid):
                    exited = True
                    break
                await asyncio.sleep(0.1)
        return {"case": case, "status": status, "steps": steps, "content": contents,
                "calls_observed": state.get("calls", 0), "fixture_pid": pid,
                "fixture_exited": exited, "sentinel_inherited": state.get("sentinel_inherited"),
                "scope": "fixed-local-fixture-only; no production registration or ledger"}
