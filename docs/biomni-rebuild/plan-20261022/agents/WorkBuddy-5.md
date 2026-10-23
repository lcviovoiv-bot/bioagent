# WorkBuddy-5 — WB-EVENTS-05

持久事件SSE续传、取消与归属检查。

先读[36总令](../36_WorkBuddy六包启动令.md)、[35复审](../35_WB123与QC13交付复审.md)。你不是独自在仓库工作，不回退别人修改。

- branch: `workbuddy/bioagent-run-events-20261023`
- base: `b69a4dd559109f7a1a5df003be5e6f631fbed7f1`
- PR base: `codex/bioagent-dialogue-foundation-20261023`

## 独占文件

- `src/app/api/agent-runs/[id]/events/route.ts`
- `src/lib/agent/runtime/event-stream.ts`
- `tests/agent-events-resume.test.ts`
- `docs/biomni-rebuild/evidence/wb-next6-20261023/workbuddy-5/`

## 必做与验收

1. 沿用真实AgentRunEvent持久序列，Last-Event-ID优先于after；仅接受非负安全整数，畸形400，不能静默回0导致重复整段。输出id与seq一致，排序递增，重连从严格大于cursor继续。
2. 先认证并校验owned run，分页发送前再检查当前run归属，不在对象删除/转移后继续吐旧事件。跨owner/project/run均不泄露；不要改为只信客户端runId。
3. 终态事件超过100条仍完整分页后关闭；客户端abort/cancel立即停循环、移除监听/定时器，不产生悬置Promise或忙循环。中途DB异常允许重连，不发送虚假done。
4. 心跳不推进cursor，JSON负载安全序列化防SSE帧注入；既有事件type和持久seq不重写，保留原用户可见事件，禁止展示凭据或私有推理。不要声称网络恰好一次，消费端按id去重。
5. 真实route流读取测试覆盖>100、Last-Event-ID重连、两个run相同seq隔离、invalid/large cursor、terminal/abort/error，受控计时缩短验证；不改store/worker/schema或Qclaw stream-client。

## 交付

回执身份编号、实际独占工作树、完整base/head、branch、文件和git status后按36执行；4/5/6新实例主控确认后写入。提交完整SHA、真实命令/退出码、负例、证据与未验证项。1/2/3继续原PR，4/5/6各一个新PR。共享CI/依赖/schema/auth/账务/worker由主控；不得安装、收费调用、写生产、擅自合并。不把helper/fixture/SSR当真实端到端。
