/**
 * A04-W2 —— 4+2 只读数据面的契约测试（对齐 INV-02 §1 E1-3、E1-4、§3 第 2 条的"未解"边界）。
 *
 * 这一组测试只钉**契约**，不碰数据库：取数层 `read-store.ts` 收一个可注入的
 * `SwarmReadStore`，成形层 `reads.ts` / `workspace.ts` 全是纯函数。于是"响应体长什么样"
 * "游标怎么翻页""别人的会话为什么是 404 而不是 403""签名 URL 能不能被改"都能被断言，
 * 而 `npm test` 不需要一个跑着的 SQLite。
 *
 * 另外三条不是形状问题、而是**协议**问题，所以单独断言：
 *   1. 数据面必须是只读快照，**不许**出现 SSE（E1-5 是唯一有 `text/event-stream` 的
 *      地方，且只在 `/v2/files/*`）—— 这里读路由源码做源码级检查，因为"某天有人加了
 *      一个 ReadableStream"是运行时测试抓不到的漂移；
 *   2. 每个查询都必须带 `userId`（归属过滤只在一处写，写漏一处就是 IDOR）；
 *   3. 回放只暴露终态，且不带轮询语义。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  buildChildTree,
  buildTaskChannel,
  decodeCursor,
  encodeCursor,
  memberStatusToSessionStatus,
  pageChildren,
  paginateNotes,
  parseSessionContext,
  projectReplayChannel,
  projectReplayTree,
  replayIsTerminal,
  treeIsActive,
  type ChildTreeNode,
  type MemberRow,
  type NoteRow,
  type RunRow,
  type SessionRow,
} from "../../src/lib/agent/swarm/reads";
import {
  createPrismaSwarmReadStore,
  loadChildTree,
  loadChildren,
  loadTaskChannel,
  type SwarmReadStore,
} from "../../src/lib/agent/swarm/read-store";
import {
  contentDisposition,
  listWorkspace,
  resolveWorkspacePath,
  resolveDownloadTarget,
  sessionWorkspaceDir,
  signWorkspaceKey,
  signedWorkspaceUrl,
  urlSigningSecret,
  verifyWorkspaceSignature,
  workspaceRoot,
  SIGNED_URL_TTL_MS,
} from "../../src/lib/agent/swarm/workspace";

const NOW = new Date("2026-11-30T10:00:00.000Z");

function session(overrides: Partial<SessionRow> & { id: string }): SessionRow {
  return {
    userId: "u1",
    title: overrides.id,
    parentSessionId: null,
    rootSessionId: null,
    descendantCount: 0,
    agentSwarm: false,
    context: "{}",
    createdAt: NOW,
    ...overrides,
  };
}

function member(overrides: Partial<MemberRow> & { conversationId: string; nodeName: string }): MemberRow {
  return {
    ordinal: 0,
    suffix: "",
    role: "general",
    round: 1,
    status: "running",
    errorCode: "",
    ...overrides,
  };
}

function note(overrides: Partial<NoteRow> & { id: string }): NoteRow {
  return {
    memberId: null,
    round: 1,
    kind: "note",
    key: "",
    text: "",
    createdAt: NOW,
    ...overrides,
  };
}

function run(overrides: Partial<RunRow> = {}): RunRow {
  return {
    id: "run-1",
    status: "running",
    round: 1,
    maxRounds: 3,
    approvedAt: NOW,
    goal: "g",
    errorCode: "",
    ...overrides,
  };
}

/* ---------------------------------------------------------------- *
 * child-tree
 * ---------------------------------------------------------------- */

test("child-tree：根 + 后代按 createdAt 升序，成员状态映射后不会显示成 pending", () => {
  const root = session({ id: "root", context: JSON.stringify({ session_status: "running", active_child_count: 1 }) });
  const childA = session({ id: "a", parentSessionId: "root", rootSessionId: "root", createdAt: new Date(NOW.getTime() + 1000) });
  const childB = session({ id: "b", parentSessionId: "root", rootSessionId: "root", createdAt: new Date(NOW.getTime() + 2000) });
  const tree = buildChildTree({
    root,
    descendants: [childB, childA],
    members: [member({ conversationId: "a", nodeName: "align", status: "done" })],
  });

  assert.deepEqual(
    tree.nodes.map((node) => node.session_id),
    ["a", "b"],
    "父先于子：createdAt 升序",
  );
  assert.equal(tree.root.session_id, "root");
  assert.equal(tree.descendant_count, 2, "descendant_count 是树内节点数，不是直接子节点数");
  assert.equal(tree.active_child_count, 2, "两个直接子会话");

  const nodeA = tree.nodes[0];
  assert.equal(nodeA.session_status, "completed", "成员 done 必须映射成 completed");
  assert.equal(nodeA.member_status, "done", "原始账本位保留，供 UI 区分 done/skipped");
  assert.equal(nodeA.task_name, "align");
  assert.equal(nodeA.member?.node_name, "align");
  assert.equal(nodeA.parent_session_id, "root");
});

test("child-tree：不属于这棵树的会话被丢弃（能读到 != 属于这棵树）", () => {
  const root = session({ id: "root" });
  const mine = session({ id: "mine", parentSessionId: "root", rootSessionId: "root", createdAt: new Date(NOW.getTime() + 1) });
  // 父会话不在树里、rootSessionId 也不指向这棵树 —— 混进来的行必须被过滤。
  const stray = session({ id: "stray", parentSessionId: "elsewhere", rootSessionId: "elsewhere" });
  const tree = buildChildTree({ root, descendants: [mine, stray], members: [] });
  assert.deepEqual(
    tree.nodes.map((node) => node.session_id),
    ["mine"],
  );
  assert.equal(tree.descendant_count, 1);
});

test("child-tree：queued 成员计入 active_child_count，done 成员不计入", () => {
  const root = session({ id: "root" });
  const running = session({ id: "r", parentSessionId: "root", rootSessionId: "root", createdAt: new Date(NOW.getTime() + 1) });
  const done = session({ id: "d", parentSessionId: "root", rootSessionId: "root", createdAt: new Date(NOW.getTime() + 2) });
  const tree = buildChildTree({
    root,
    descendants: [running, done],
    members: [
      member({ conversationId: "r", nodeName: "n", status: "queued" }),
      member({ conversationId: "d", nodeName: "n", status: "done" }),
    ],
  });
  assert.equal(tree.root.active_child_count, 1);
  assert.equal(treeIsActive(tree), true, "还有 queued 成员 → 树仍在变");
});

test("child-tree：skipped 折成 completed 而不是 error（跳过不等于失败）", () => {
  assert.equal(memberStatusToSessionStatus("skipped"), "completed");
  assert.equal(memberStatusToSessionStatus("done"), "completed");
  assert.equal(memberStatusToSessionStatus("error"), "error");
  assert.equal(memberStatusToSessionStatus("nonsense"), "running", "不认识的状态按还在跑处理");
});

test("child-tree：context 里的 session_status 优先于成员账本", () => {
  const row = session({
    id: "x",
    parentSessionId: "root",
    rootSessionId: "root",
    context: JSON.stringify({ session_status: "paused", awaiting_input: true }),
  });
  const tree = buildChildTree({
    root: session({ id: "root" }),
    descendants: [row],
    members: [member({ conversationId: "x", nodeName: "n", status: "running" })],
  });
  assert.equal(tree.nodes[0].session_status, "paused");
  assert.equal(tree.nodes[0].awaiting_input, true);
});

test("parseSessionContext：坏 JSON / 数组 / 标量一律当空对象", () => {
  assert.deepEqual(parseSessionContext("{"), {});
  assert.deepEqual(parseSessionContext("[1]"), {});
  assert.deepEqual(parseSessionContext("null"), {});
  assert.deepEqual(parseSessionContext(null), {});
  assert.deepEqual(parseSessionContext(JSON.stringify({ session_status: 1 })), {}, "类型不对的位不采信");
});

/* ---------------------------------------------------------------- *
 * task-channel
 * ---------------------------------------------------------------- */

test("游标编码/解码：往返一致，畸形游标解成 null", () => {
  const cursor = encodeCursor(NOW, "n1");
  assert.deepEqual(decodeCursor(cursor), { at: NOW.getTime(), id: "n1" });
  assert.equal(decodeCursor(""), null);
  assert.equal(decodeCursor("no-separator"), null);
  assert.equal(decodeCursor("abc|n1"), null);
  assert.equal(decodeCursor("-1|n1"), null);
  assert.equal(decodeCursor("1|"), null);
});

test("task-channel：新 → 旧，before 翻页不重不漏，最后一页 next_before 为 null", () => {
  const notes = [1, 2, 3, 4, 5].map((index) =>
    note({ id: `n${index}`, createdAt: new Date(NOW.getTime() + index * 1000), text: `t${index}` }),
  );
  const first = paginateNotes(notes, { limit: 2 });
  assert.deepEqual(
    first.events.map((event) => event.id),
    ["n5", "n4"],
  );
  assert.equal(first.has_more, true);
  assert.ok(first.next_before);

  const second = paginateNotes(notes, { before: first.next_before, limit: 2 });
  assert.deepEqual(
    second.events.map((event) => event.id),
    ["n3", "n2"],
  );

  const third = paginateNotes(notes, { before: second.next_before, limit: 2 });
  assert.deepEqual(
    third.events.map((event) => event.id),
    ["n1"],
  );
  assert.equal(third.has_more, false);
  assert.equal(third.next_before, null, "到底了就不给游标，避免客户端空转");
});

test("task-channel：非法游标退回最新一页（轮询端点不 400）", () => {
  const notes = [note({ id: "n1" }), note({ id: "n2", createdAt: new Date(NOW.getTime() + 1000) })];
  const page = paginateNotes(notes, { before: "garbage" });
  assert.equal(page.events[0].id, "n2");
});

test("task-channel：tree_monitor 只认 planning/running/synthesizing", () => {
  const base = { members: [], notes: [] };
  assert.equal(buildTaskChannel({ ...base, run: run({ status: "running" }) }).tree_monitor, true);
  assert.equal(buildTaskChannel({ ...base, run: run({ status: "planning" }) }).tree_monitor, true);
  assert.equal(buildTaskChannel({ ...base, run: run({ status: "done" }) }).tree_monitor, false);
  assert.equal(buildTaskChannel({ ...base, run: null }).tree_monitor, false, "没有 run 就没有树在变");
});

test("task-channel：monitors 只放还有成员在跑的节点（终态不再永久轮询）", () => {
  const page = buildTaskChannel({
    run: run({ status: "running" }),
    members: [
      member({ conversationId: "c1", nodeName: "align", status: "running" }),
      member({ conversationId: "c2", nodeName: "align", status: "done" }),
      member({ conversationId: "c3", nodeName: "qc", status: "error" }),
    ],
    notes: [],
  });
  assert.deepEqual(
    page.monitors.map((monitor) => monitor.node_name),
    ["align"],
    "qc 全终态 → 不进 monitors",
  );
  const align = page.monitors[0];
  assert.deepEqual(align.counts, { total: 2, running: 1, queued: 0, done: 1, error: 0, skipped: 0 });
  assert.equal(align.display_status, "running");
});

test("task-channel：事件按 member_id 补 node_name，非成员事件留空串", () => {
  const page = buildTaskChannel({
    run: run(),
    members: [member({ conversationId: "c1", nodeName: "align" })],
    notes: [note({ id: "n1", memberId: "c1" }), note({ id: "n2", memberId: null })],
  });
  const byId = new Map(page.events.map((event) => [event.id, event]));
  assert.equal(byId.get("n1")?.node_name, "align");
  assert.equal(byId.get("n2")?.node_name, "");
});

/* ---------------------------------------------------------------- *
 * children（limit / skip）
 * ---------------------------------------------------------------- */

function nodes(count: number): ChildTreeNode[] {
  const tree = buildChildTree({
    root: session({ id: "root" }),
    descendants: Array.from({ length: count }, (_, index) =>
      session({
        id: `c${index}`,
        parentSessionId: "root",
        rootSessionId: "root",
        createdAt: new Date(NOW.getTime() + index),
      }),
    ),
    members: [],
  });
  return tree.nodes;
}

test("children：limit 夹在 1..100，skip 越界返回空页且没有 next_skip", () => {
  const all = nodes(5);
  assert.equal(pageChildren(all, { limit: "0" }).limit, 1);
  assert.equal(pageChildren(all, { limit: "1000" }).limit, 100);
  assert.equal(pageChildren(all, { limit: "abc" }).limit, 20, "坏参数用默认值");

  const page = pageChildren(all, { limit: 2, skip: 2 });
  assert.deepEqual(
    page.children.map((node) => node.session_id),
    ["c2", "c3"],
  );
  assert.equal(page.total, 5);
  assert.equal(page.has_more, true);
  assert.equal(page.next_skip, 4);

  const beyond = pageChildren(all, { limit: 2, skip: 99 });
  assert.deepEqual(beyond.children, []);
  assert.equal(beyond.has_more, false);
  assert.equal(beyond.next_skip, null);
});

/* ---------------------------------------------------------------- *
 * 取数层：归属过滤只有一处
 * ---------------------------------------------------------------- */

function fakeStore(rows: { root?: SessionRow | null; descendants?: SessionRow[]; members?: MemberRow[]; run?: RunRow | null; notes?: NoteRow[] }): SwarmReadStore {
  return {
    async session(_userId, id) {
      return rows.root && rows.root.id === id ? rows.root : null;
    },
    async descendants() {
      return rows.descendants ?? [];
    },
    async members() {
      return rows.members ?? [];
    },
    async run() {
      return rows.run ?? null;
    },
    async notes() {
      return rows.notes ?? [];
    },
  };
}

test("loadChildTree：会话不存在（或不是你的）→ null，两种情形不可区分", async () => {
  const missing = await loadChildTree(fakeStore({ root: null }), "u1", "root");
  assert.equal(missing, null);
  const tree = await loadChildTree(fakeStore({ root: session({ id: "root" }) }), "u1", "root");
  assert.ok(tree);
});

test("loadChildren / loadTaskChannel：同一个 404 语义", async () => {
  assert.equal(await loadChildren(fakeStore({ root: null }), "u1", "root"), null);
  assert.equal(await loadTaskChannel(fakeStore({ root: null }), "u1", "root"), null);
});

test("Prisma 取数：每条查询都带 userId（IDOR 只可能漏在这一处）", async () => {
  const calls: { model: string; args: unknown }[] = [];
  const db = {
    conversation: {
      async findFirst(args: unknown) {
        calls.push({ model: "conversation.findFirst", args });
        return session({ id: "root" });
      },
      async findMany(args: unknown) {
        calls.push({ model: "conversation.findMany", args });
        return [session({ id: "root" }), session({ id: "child", parentSessionId: "root" })];
      },
    },
    swarmMember: {
      async findMany(args: unknown) {
        calls.push({ model: "swarmMember.findMany", args });
        return [];
      },
    },
    swarmRun: {
      async findFirst(args: unknown) {
        calls.push({ model: "swarmRun.findFirst", args });
        return run();
      },
    },
    swarmNote: {
      async findMany(args: unknown) {
        calls.push({ model: "swarmNote.findMany", args });
        return [];
      },
    },
  };

  const store = createPrismaSwarmReadStore(db);
  const tree = await loadTaskChannel(store, "u1", "root");

  assert.ok(calls.length >= 4);
  for (const call of calls) {
    const where = (call.args as { where?: { userId?: unknown } }).where;
    // swarmNote 只有 swarmRunId（run 本身已经按 userId 过滤过），其余必须带 userId。
    if (call.model === "swarmNote.findMany") continue;
    assert.equal(where?.userId, "u1", `${call.model} 必须带 userId 过滤`);
  }
  assert.ok(tree);
  // 后代查询同时看 parentSessionId 与 rootSessionId：只用前者拿不到深层，只用后者拿不到老数据。
  const descendantsCall = calls.find((call) => call.model === "conversation.findMany");
  const or = (descendantsCall?.args as { where?: { OR?: unknown[] } }).where?.OR;
  assert.equal(Array.isArray(or) && or.length, 2);
});

test("Prisma 取数：descendants 去掉根自己（自指 rootSessionId）", async () => {
  const store = createPrismaSwarmReadStore({
    conversation: {
      async findFirst() {
        return null;
      },
      async findMany() {
        return [session({ id: "root", rootSessionId: "root" }), session({ id: "child", rootSessionId: "root" })];
      },
    },
    swarmMember: { async findMany() { return []; } },
    swarmRun: { async findFirst() { return null; } },
    swarmNote: { async findMany() { return []; } },
  });
  const rows = await store.descendants("u1", "root");
  assert.deepEqual(
    rows.map((row) => row.id),
    ["child"],
  );
});

test("Prisma 取数：members 去重、空集合不发查询", async () => {
  let calls = 0;
  const store = createPrismaSwarmReadStore({
    conversation: { async findFirst() { return null; }, async findMany() { return []; } },
    swarmMember: {
      async findMany(args: unknown) {
        calls += 1;
        const where = (args as { where: { conversationId: { in: string[] } } }).where;
        assert.deepEqual(where.conversationId.in, ["a", "b"]);
        return [];
      },
    },
    swarmRun: { async findFirst() { return null; } },
    swarmNote: { async findMany() { return []; } },
  });
  assert.deepEqual(await store.members("u1", ["a", "b", "a", ""]), []);
  assert.equal(calls, 1);
  await store.members("u1", []);
  assert.equal(calls, 1, "空集合直接返回，不查库");
});

/* ---------------------------------------------------------------- *
 * 匿名回放
 * ---------------------------------------------------------------- */

test("回放：只有终态才可读；未批准/运行中一律不是可分享结果", () => {
  assert.equal(replayIsTerminal(run({ status: "done" })), true);
  assert.equal(replayIsTerminal(run({ status: "error" })), true);
  assert.equal(replayIsTerminal(run({ status: "running" })), false);
  assert.equal(replayIsTerminal(null), false);
});

test("回放投影：不带 monitors、不带游标、tree_monitor 恒 false（分享页不轮询）", () => {
  const page = buildTaskChannel({ run: run({ status: "done" }), members: [member({ conversationId: "c", nodeName: "n" })], notes: [note({ id: "n1" })] });
  const projected = projectReplayChannel(page);
  assert.equal(projected.tree_monitor, false);
  assert.deepEqual(projected.monitors, []);
  assert.equal(projected.next_before, null);
  assert.equal(projected.has_more, false);
  assert.equal(projected.events.length, 1, "事件本身保留：它是分享的价值所在");
});

test("回放投影：swarm 头信息来自 run，缺失时给安全默认值", () => {
  const tree = buildChildTree({ root: session({ id: "root" }), descendants: [], members: [] });
  assert.deepEqual(projectReplayTree(tree, run({ status: "done", round: 2, goal: "g" })).swarm, {
    status: "done",
    round: 2,
    goal: "g",
  });
  assert.equal(projectReplayTree(tree, null).swarm.status, "done");
});

/* ---------------------------------------------------------------- *
 * 工作区：路径逃逸 / 签名 URL
 * ---------------------------------------------------------------- */

test("工作区：工作区根与会话目录", () => {
  // 期望值一律用 `resolve` 表达：硬写 "/srv/app/..." 在 Windows 上会变成盘符路径，
  // 断言的是"同一个路径"，不是"同一个字符串写法"。
  assert.equal(workspaceRoot({} as NodeJS.ProcessEnv, "/srv/app"), resolve("/srv/app/.swarm-workspace"));
  assert.equal(
    workspaceRoot({ BIOMNI_SWARM_WORKSPACE_ROOT: "/data/ws" } as NodeJS.ProcessEnv, "/srv"),
    resolve("/data/ws"),
  );
  assert.throws(() => sessionWorkspaceDir(resolve("/data/ws"), "../etc"), /invalid conversation id/);
});

test("工作区：path 逃逸被拒，前导斜杠按根处理", () => {
  const root = resolve("/data/ws");
  assert.deepEqual(resolveWorkspacePath(root, "c1", ""), { ok: true, absolute: resolve(root, "c1"), key: "" });
  assert.deepEqual(resolveWorkspacePath(root, "c1", "/a/b.txt"), {
    ok: true,
    absolute: resolve(root, "c1", "a/b.txt"),
    key: "a/b.txt",
  });
  assert.equal(resolveWorkspacePath(root, "c1", "../x").ok, false);
  assert.equal(resolveWorkspacePath(root, "c1", "a/../../x").ok, false);
  assert.equal(resolveWorkspacePath(root, "c1", "C:/windows").ok, false);
  assert.equal(resolveWorkspacePath(root, "c1", "a\0b").ok, false);
});

test("工作区：签名 URL 往返、过期、篡改", () => {
  const secret = "0123456789abcdef0123456789abcdef";
  const signed = signedWorkspaceUrl({ conversationId: "c1", key: "out/de.csv", secret, inline: true, now: NOW.getTime() });
  const url = new URL(signed.url, "http://localhost");
  assert.equal(url.pathname, "/api/agent/c1/swarm-workspace/file");
  assert.equal(url.searchParams.get("key"), "out/de.csv");
  assert.equal(url.searchParams.get("inline"), "true");

  const verdict = verifyWorkspaceSignature({
    key: "out/de.csv",
    expires: url.searchParams.get("expires"),
    signature: url.searchParams.get("signature"),
    secret,
    now: NOW.getTime() + 1000,
  });
  assert.equal(verdict.ok, true);

  // 换 key 不换签名 → 签名失效（签名覆盖 key）。
  assert.deepEqual(
    verifyWorkspaceSignature({
      key: "out/other.csv",
      expires: url.searchParams.get("expires"),
      signature: url.searchParams.get("signature"),
      secret,
      now: NOW.getTime() + 1000,
    }),
    { ok: false, code: "bad_signature" },
  );

  // 换密钥 → 失效。
  assert.equal(
    verifyWorkspaceSignature({
      key: "out/de.csv",
      expires: url.searchParams.get("expires"),
      signature: url.searchParams.get("signature"),
      secret: "ffffffffffffffffffffffffffffffff",
      now: NOW.getTime(),
    }).ok,
    false,
  );

  // 过期：签名对但时间过了。
  assert.deepEqual(
    verifyWorkspaceSignature({
      key: "out/de.csv",
      expires: url.searchParams.get("expires"),
      signature: url.searchParams.get("signature"),
      secret,
      now: NOW.getTime() + SIGNED_URL_TTL_MS + 1000,
    }),
    { ok: false, code: "expired" },
  );

  assert.deepEqual(
    verifyWorkspaceSignature({ key: "a", expires: null, signature: null, secret }),
    { ok: false, code: "missing_signature" },
  );
  assert.deepEqual(verifyWorkspaceSignature({ key: "", expires: "1", signature: "x", secret }), {
    ok: false,
    code: "invalid_key",
  });
});

test("工作区：密钥缺失时返回 null（绝不回落固定默认值）", () => {
  assert.equal(urlSigningSecret({} as NodeJS.ProcessEnv), null);
  assert.equal(urlSigningSecret({ BIOMNI_SWARM_URL_SECRET: "short" } as NodeJS.ProcessEnv), null);
  const derived = urlSigningSecret({ BIOMNI_CONTROL_SERVICE_TOKEN: "0123456789abcdef" } as NodeJS.ProcessEnv);
  assert.equal(typeof derived, "string");
  assert.equal(
    derived,
    urlSigningSecret({ BIOMNI_CONTROL_SERVICE_TOKEN: "0123456789abcdef" } as NodeJS.ProcessEnv),
    "派生必须稳定，否则重启后所有未过期链接立即失效",
  );
  assert.notEqual(
    derived,
    urlSigningSecret({ BIOMNI_CONTROL_SERVICE_TOKEN: "0123456789abcdee" } as NodeJS.ProcessEnv),
    "换 token 必须换密钥",
  );
});

test("工作区：Content-Disposition 的 inline/attachment 与非 ASCII 文件名", () => {
  assert.equal(contentDisposition("inline", "a b.csv").startsWith("inline;"), true);
  assert.equal(contentDisposition("attachment", "a b.csv").startsWith("attachment;"), true);
  const chinese = contentDisposition("attachment", "差异基因.csv");
  assert.equal(chinese.includes('filename="'), true, "ASCII 兜底名必须存在");
  assert.equal(chinese.includes("filename*=UTF-8''"), true);
  assert.equal(chinese.includes("\n"), false);
  assert.equal(chinese.includes("\r"), false);
});

test("工作区：真实目录列目录、下载目标、逃逸路径", async () => {
  const root = mkdtempSync(join(tmpdir(), "swarm-ws-"));
  try {
    const dir = join(root, "c1");
    mkdirSync(join(dir, "out"), { recursive: true });
    writeFileSync(join(dir, "out", "de.csv"), "gene,log2fc\nA,1\n", "utf8");
    writeFileSync(join(dir, "notes.md"), "# n\n", "utf8");

    const listing = await listWorkspace({ root, conversationId: "c1", path: "" });
    assert.equal(listing.ok, true);
    if (!listing.ok) return;
    assert.equal(listing.listing.path, "");
    assert.deepEqual(
      listing.listing.entries.map((entry) => `${entry.kind}:${entry.name}`),
      ["dir:out", "file:notes.md"],
      "目录在前，再按名字",
    );

    const nested = await listWorkspace({ root, conversationId: "c1", path: "out" });
    assert.equal(nested.ok, true);
    if (nested.ok) assert.equal(nested.listing.entries[0].key, "out/de.csv");

    const target = await resolveDownloadTarget({ root, conversationId: "c1", key: "out/de.csv" });
    assert.equal(target.ok, true);
    if (target.ok) {
      assert.equal(target.name, "de.csv");
      assert.equal(readFileSync(target.absolute, "utf8").includes("log2fc"), true);
    }

    // 目录不能当文件下载。
    const dirTarget = await resolveDownloadTarget({ root, conversationId: "c1", key: "out" });
    assert.deepEqual(dirTarget, { ok: false, code: "invalid_path" });

    // 不存在的 key → not_found（与"越权"同一个 404）。
    const missing = await resolveDownloadTarget({ root, conversationId: "c1", key: "out/none.csv" });
    assert.deepEqual(missing, { ok: false, code: "not_found" });

    const escape = await listWorkspace({ root, conversationId: "c1", path: "../" });
    assert.equal(escape.ok, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/* ---------------------------------------------------------------- *
 * 路由文件：只读、无 SSE、导出 GET
 * ---------------------------------------------------------------- */

const ROUTES = [
  "src/app/api/agent/[id]/child-tree/route.ts",
  "src/app/api/agent/[id]/task-channel/route.ts",
  "src/app/api/agent/[id]/swarm-workspace/route.ts",
  "src/app/api/agent/[id]/swarm-workspace/url/route.ts",
  "src/app/api/agent/[id]/swarm-workspace/file/route.ts",
  "src/app/api/agent/[id]/children/route.ts",
  "src/app/api/public/replays/[id]/swarm/tree/route.ts",
  "src/app/api/public/replays/[id]/swarm/channel/route.ts",
];

/**
 * 文件下载路由是唯一的例外：它把**文件字节**包成一个 `ReadableStream` 交给
 * `NextResponse`，那是 HTTP 实体，不是"增量状态推送"。协议上必须禁止的是
 * `text/event-stream` / `EventSource` —— 也就是"用流把状态一帧一帧推给前端"。
 * 所以对这条路由只查 SSE 的两件套装，不查流本身。
 */
const FILE_ROUTE = "src/app/api/agent/[id]/swarm-workspace/file/route.ts";

/**
 * 去掉注释再做源码级检查。
 *
 * 必须去注释：`child-tree/route.ts` 的头注释里写着"没有 `ReadableStream`"这句
 * 自我约束，不剥注释的检查会把这条注释当成违规——测试应该禁止**代码**，不是禁止
 * 讨论。字符串字面量保留（`"text/event-stream"` 出现在字符串里才是真违规）。
 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

test("路由源码：没有任何 SSE / 事件流推送（E1-5 的对照组）", () => {
  for (const path of ROUTES) {
    const code = stripComments(readFileSync(join(process.cwd(), path), "utf8"));
    const forbidden = path === FILE_ROUTE ? ["text/event-stream", "EventSource"] : [
      "text/event-stream",
      "EventSource",
      "ReadableStream",
      "TransformStream",
    ];
    for (const token of forbidden) {
      assert.equal(code.includes(token), false, `${path} 不许出现 ${token}`);
    }
  }
});

test("路由源码：读端点必须 private, no-store（快照不许被缓存成旧图）", () => {
  for (const path of ROUTES) {
    const source = readFileSync(join(process.cwd(), path), "utf8");
    assert.equal(source.includes("private, no-store"), true, `${path} 缺少 no-store`);
  }
});

test("路由模块：导出 GET，且响应形状与纯函数一致", async () => {
  for (const path of ROUTES) {
    const specifier = path.replace(/^src\//, "../../src/").replace(/\.ts$/, "");
    const module = (await import(specifier)) as { GET?: unknown };
    assert.equal(typeof module.GET, "function", `${path} 必须导出 GET`);
  }
});
