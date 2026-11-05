# WB-SSE-08 交付证据 — WorkBuddy-5

持久事件 SSE 寿命与背压收口（在 #227/WB-EVENTS-05 之上增强，替代旧分支）。

## 身份与版本

- 包：WB5 / WB-SSE-08
- worktree：`/e/workbuddy/biogenius/wt-v31-wb5`（Windows `E:\workbuddy\biogenius\wt-v31-wb5`）
- branch：`workbuddy/bioagent-run-events-main-20261023`
- base SHA：`42ca86f4e38fd08a06f0ebb0f271e7e88f09ff5f`（= main）
- head SHA：本回执所在提交（`git rev-parse HEAD`）
- 目标分支：main
- 来源候选（旧 #227）：`9f206d789772f6f1a1f7bca0ba3d8a4848aa71f2`（WB-EVENTS-05，已由本包增强后替代；旧 #227 及对话基线由主控决定是否废弃）

## 交付文件（全部在独占范围内）

| 文件 | 动作 |
|------|------|
| `src/lib/agent/runtime/event-stream.ts` | 新增（纯 helper + 有界背压缓冲） |
| `src/app/api/agent-runs/[id]/events/route.ts` | 重构 |
| `tests/agent-events-resume.test.ts` | 新增（18 条） |
| `docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-5/README.md` | 新增（本文件） |

未触碰：runtime store/worker、Qclaw stream-client、共享 DTO、schema、auth、wallet、CI/workflow、package-lock。

## 验收结果

- 测试命令：`NODE_ENV=test BIOGENIUS_TEST_MODE=1 ./node_modules/.bin/tsx --import ./scripts/test-env.ts --test --test-concurrency=1 tests/agent-events-resume.test.ts`
- 退出码：0
- 通过：18/18（18 tests, 2 suites, 0 fail）
- 类型检查：`npx tsc --noEmit` 退出码 0
- 回归：`tests/agent-runtime.test.ts` 4/4 通过（其 streamEvents 用例不受影响）

## 实现要点（对照验收）

1. **有界连接寿命 + 轮询/心跳/批大小/缓冲上限**：`EVENT_CONNECTION_MAX_MS=25s`、`EVENT_POLL_MS=500ms`、`EVENT_HEARTBEAT_MS=10s`、`EVENT_PAGE_SIZE=100`、`EVENT_BUFFER_MAX_EVENTS=100`、`EVENT_BUFFER_MAX_BYTES=64KiB`。均冻结为默认值，`readEventTuning()` 支持环境变量覆盖（仅作运维/测试 seam，未设时恒回退默认值）。
2. **背压**：`BoundedFrameBuffer` 生产者 `push` 在缓冲达事件/字节上限时阻塞，消费者 `take` 在空时阻塞；`ReadableStream` 用 `pull` 驱动，天然尊重 `desiredSize`。慢消费者最多领先 `bufferMaxEvents` 帧，不会无界 enqueue/全量查询/busy loop。
3. **续传以持久游标为准**：`id: seq`，`Last-Event-ID` 优先于 `after`，畸形/负数/小数/超安全整数 → 400（不静默回 0）；每页前重查归属（`getOwnedRun`）；按 `seq` 升序（`@@unique([runId, seq])`），同时间戳多事件不遗漏不重复；`cursor` 仅在帧进入有界缓冲后推进，断线时客户端以自身 `Last-Event-ID` 恢复，未交付事件不被视为已确认。
4. **鉴权/清理**：先 `requireLinkedUser` + `getOwnedRun`，无任何帧前不泄露；断线（`req.signal` abort + `cancel()`）、超时、终态、权限失效均 `buffer.abort()`/`close()` 并唤醒生产者与消费者，`abortableDelay` 清理定时器与 abort 监听；心跳为注释帧，不推进 cursor、不伪装业务进展；既有会话授权语义未扩权。
5. **真实 ReadableStream 验证**：测试覆盖慢读（120 帧 8ms 间隔逐帧核对顺序）、断开重连（消费 5 帧后 cancel，按末消费 id 重连无缺无重）、追加事件（running run 实时追加 3 条）、持久重启（bounded lifetime 关闭后重连续传 4,5）、预算边界（250ms 寿命 + 缓冲上限单测）、同时间戳 40 帧、>100 分页边界（250 帧）、SSE 帧注入防护。

## 关键负例

- `after=abc`、`after=99999999999999999999999` → 400 `invalid_cursor`（不静默回 0）。
- 跨 owner run → 404（不泄露）。
- `type` 含 CR/LF → 剥离；payload 非法 JSON → `{}`，不裸发。
- 缓冲满时第 4 帧 push 在 60ms race 内保持 blocked（证明不越界）。

## 诚实声明（未验项）

- 未跑生产构建与 CI；CI 未启动不算通过。
- 测试用独立临时 SQLite + 哨兵，非生产数据。
- `tests/verified-execution.e2e.test.ts` 在本机失败，原因是其硬编码 `D:\Bioserver\biogenius\node_modules\@prisma\engines` 与 `D:\Bioserver\.venvs\biomni-verified` 不存在（该机环境路径），与本包改动无关；本包未修改该文件。
- 不宣称网络恰好一次（消费端按 id 去重；SSE 重连按 `seq > cursor` 保证不丢不重）。
