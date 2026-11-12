import assert from "node:assert/strict";
import { test } from "node:test";
import {
  dockTodoState,
  dockTodosFromEvents,
  dockTodosFromMessages,
  dockTodosFromTodoWriteArgs,
  sessionDockTodoItems,
} from "../src/lib/agent/biomni/todo-write-items";

test("dockTodoState maps Biomni and Claude statuses", () => {
  assert.equal(dockTodoState("completed"), "done");
  assert.equal(dockTodoState("done"), "done");
  assert.equal(dockTodoState("in_progress"), "running");
  assert.equal(dockTodoState("running"), "running");
  assert.equal(dockTodoState("pending"), "pending");
  assert.equal(dockTodoState("cancelled"), "pending");
  assert.equal(dockTodoState(undefined), "pending");
});

test("Biomni TodoWrite steps args become dock rows", () => {
  const items = dockTodosFromTodoWriteArgs({
    description: "Create todo list",
    steps: [
      { title: "Set up workspace", status: "in_progress", note: "copy scripts" },
      { title: "Run QC", status: "pending" },
      { title: "Export tables", status: "completed" },
    ],
  });
  assert.deepEqual(items, [
    { id: "todo-0", label: "Set up workspace", state: "running" },
    { id: "todo-1", label: "Run QC", state: "pending" },
    { id: "todo-2", label: "Export tables", state: "done" },
  ]);
});

test("Claude TodoWrite todos args become dock rows", () => {
  const items = dockTodosFromTodoWriteArgs(
    JSON.stringify({
      merge: false,
      todos: [
        { id: "a", content: "Wire dock", status: "in_progress" },
        { id: "b", content: "Add tests", status: "pending" },
      ],
    }),
  );
  assert.deepEqual(items, [
    { id: "a", label: "Wire dock", state: "running" },
    { id: "b", label: "Add tests", state: "pending" },
  ]);
});

test("malformed or truncated TodoWrite args yield no rows", () => {
  assert.deepEqual(dockTodosFromTodoWriteArgs("{\"steps\":[{\"title\":\"x\"…[truncated]"), []);
  assert.deepEqual(dockTodosFromTodoWriteArgs(null), []);
  assert.deepEqual(dockTodosFromTodoWriteArgs({ steps: [{ note: "no title" }] }), []);
});

test("latest TodoWrite tool_call wins; merge patches by id", () => {
  const events = [
    {
      type: "tool_call",
      name: "TodoWrite",
      args: {
        steps: [
          { title: "One", status: "in_progress" },
          { title: "Two", status: "pending" },
        ],
      },
    },
    {
      type: "tool_call",
      name: "Bash",
      args: { command: "echo hi" },
    },
    {
      type: "tool_call",
      name: "TodoWrite",
      args: {
        steps: [
          { title: "One", status: "completed" },
          { title: "Two", status: "in_progress" },
          { title: "Three", status: "pending" },
        ],
      },
    },
  ];
  assert.deepEqual(dockTodosFromEvents(events), [
    { id: "todo-0", label: "One", state: "done" },
    { id: "todo-1", label: "Two", state: "running" },
    { id: "todo-2", label: "Three", state: "pending" },
  ]);

  const merged = dockTodosFromEvents([
    {
      type: "tool_call",
      name: "todo_write",
      args: {
        todos: [
          { id: "a", content: "First", status: "pending" },
          { id: "b", content: "Second", status: "pending" },
        ],
      },
    },
    {
      type: "tool_use",
      name: "TodoWrite",
      args: {
        merge: true,
        todos: [{ id: "a", content: "First", status: "completed" }],
      },
    },
  ]);
  assert.deepEqual(merged, [
    { id: "a", label: "First", state: "done" },
    { id: "b", label: "Second", state: "pending" },
  ]);
});

test("dockTodosFromMessages reads a1Events then traceEvents then live stream", () => {
  const items = dockTodosFromMessages(
    [
      {
        a1Events: [
          {
            type: "tool_call",
            name: "TodoWrite",
            args: { steps: [{ title: "Stale", status: "pending" }] },
          },
        ],
        traceEvents: [
          {
            type: "tool_call",
            name: "TodoWrite",
            args: { steps: [{ title: "From trace", status: "in_progress" }] },
          },
        ],
      },
    ],
    [
      {
        type: "tool_call",
        name: "TodoWrite",
        args: {
          steps: [
            { title: "From trace", status: "completed" },
            { title: "Live next", status: "in_progress" },
          ],
        },
      },
    ],
  );
  assert.deepEqual(items, [
    { id: "todo-0", label: "From trace", state: "done" },
    { id: "todo-1", label: "Live next", state: "running" },
  ]);
});

test("sessionDockTodoItems prefers fixture todo over TodoWrite (replay lock)", () => {
  const fixture = [{ id: "step-1", label: "Fixture step", state: "done" as const }];
  assert.deepEqual(
    sessionDockTodoItems({
      fixtureTodo: fixture,
      messages: [
        {
          a1Events: [
            {
              type: "tool_call",
              name: "TodoWrite",
              args: { steps: [{ title: "Would override", status: "pending" }] },
            },
          ],
        },
      ],
    }),
    fixture,
  );
});

test("sessionDockTodoItems uses TodoWrite before plan-approval steps", () => {
  assert.deepEqual(
    sessionDockTodoItems({
      messages: [
        {
          cards: [
            {
              kind: "plan-approval",
              steps: [{ label: "Plan card step", state: "pending" }],
            },
          ],
          traceEvents: [
            {
              type: "tool_call",
              name: "TodoWrite",
              args: { steps: [{ title: "Live todo", status: "in_progress" }] },
            },
          ],
        },
      ],
    }),
    [{ id: "todo-0", label: "Live todo", state: "running" }],
  );
});

test("sessionDockTodoItems falls back to plan-approval when no TodoWrite", () => {
  assert.deepEqual(
    sessionDockTodoItems({
      messages: [
        {
          cards: [
            {
              kind: "plan-approval",
              steps: [{ label: "Only plan step", state: "running" }],
            },
          ],
        },
      ],
    }),
    [{ id: "todo-0", label: "Only plan step", state: "running" }],
  );
});

test("sessionDockTodoItems accepts in-flight live events for the active turn", () => {
  assert.deepEqual(
    sessionDockTodoItems({
      liveEvents: [
        {
          type: "tool_call",
          name: "TodoWrite",
          args: { todos: [{ id: "x", content: "Streaming step", status: "in_progress" }] },
        },
      ],
    }),
    [{ id: "x", label: "Streaming step", state: "running" }],
  );
});
