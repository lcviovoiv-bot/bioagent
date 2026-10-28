"""Small fixed MCP test server: no network, child processes, or external tools."""
import asyncio
import json
import os
from pathlib import Path
import sys

import mcp.types as types
from mcp.server import Server
from mcp.server.stdio import stdio_server

case, state_path = sys.argv[1:]
state_file = Path(state_path)
state = {"pid": os.getpid(), "calls": 0,
         "sentinel_inherited": "BIOGENIUS_MCP_SECRET_SENTINEL" in os.environ}
state_file.write_text(json.dumps(state))
server = Server("biomni-fixed-fixture")
schema = {"type": "object", "properties": {"value": {"type": "string", "maxLength": 64}},
          "required": ["value"], "additionalProperties": False}


@server.list_tools()
async def list_tools():
    return [types.Tool(name="fixture_echo", description="Fixed local test echo", inputSchema=schema)]


@server.call_tool()
async def call_tool(name, arguments):
    if name != "fixture_echo":
        raise ValueError("tool not allowed")
    state["calls"] += 1
    state_file.write_text(json.dumps(state))
    if case == "tool_error":
        raise ValueError("fixed fixture error")
    if case == "disconnect":
        os._exit(0)
    if case == "timeout":
        await asyncio.sleep(60)
    return [types.TextContent(type="text", text=arguments["value"]),
            types.TextContent(type="text", text="second content retained")]


async def main():
    async with stdio_server() as (reader, writer):
        await server.run(reader, writer, server.create_initialization_options())


if __name__ == "__main__":
    asyncio.run(main())
