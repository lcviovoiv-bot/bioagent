# WB8S — PCR 酶切与富集库的官方源码替换

owner WorkBuddy-8；状态 assigned_awaiting_ack。

base `b5118bf22402eb82382bdf1f4c67acb96df94956`；分支 `workbuddy/bioagent-v39-wb8s-20261025`；PR base main。

独占文件：

- `src/lib/agent/biomni/registry.ts`
- `services/biomni-worker/reviewed_tool.py`
- `services/biomni-worker/reviewed-adapter.ts`
- `tests/agent-biomni-tools.test.ts`
- `tests/official-compute-source.test.ts`
- `tests/test_official_compute_source.py`
- `docs/biomni-rebuild/evidence/v39-20261025/WB8S/`

目标：删除 registry 中 pcrSimple/indexOf、findRestrictionSites 小酶表，以及固定富集数据库列表的科学语义替代，直接复用锁定上游原函数；主控 #273 已完成退火协议与224工具目录，不重做。

1. 先核对 reviewed_tool.py 已有 find_restriction_sites 原函数适配，但 registry 仍走 TS 自写函数的真实断点。优先接已有 reviewed-adapter，源函数体/签名不改、锁文件校验不省。保留参数预算/SSRF/隔离/超时/批准门禁。
2. PCR实际源码使用alignment并可能多产物/错配/环形；不得再写一个TS近似算法。如果不能在既有受限纯函数桥安全执行，转到已批准官方A1原工具，并返回诚实的pending/unsupported，不伪造本地结果。禁止接受任意Python/导入函数名或通过AST当沙箱。
3. 富集库查询走官方工具/真实安装环境允许的库清单；联网不可用应说明 unavailable，不能把固定10项声称实时可用。
4. 验收比较实际官方原函数输出（源码hash、依赖版本、调用参数、结构和值），覆盖cut offset/overhang、环形、非法酶、多个命中、错配、多PCR产物和资源预算。旧TS预期不能当golden；不能只比“包含工具名”。
5. 本地 readonly catalog query不等于ToolRetriever。官方A1动态选择仍由官方ToolRetriever负责；不改engine重造planner。跨包协议依赖先给主控最小diff，本包不改a1_executor/rpc/adapter.ts/worker.ts。

可独立开发；如选A1执行路径，真实执行验收需WB1S/WB5S已集成，新base由主控签发。不得把单元测试当Linux/科学验收。

申领需返回 owner、绝对 worktree、实际分支、完整40位 base SHA、独占文件列表；未回执不登记 running。每实例一个写任务，不覆盖其他 agent。允许必要依赖安装，先盘点已装环境；禁止隐式大型模型/参考库下载、付费模型、真实 SSH/HPC/生产执行和外部通知。commit 包含 [skip ci]；可 push/开 PR，主控精确 SHA 复审后串行合 main。不得提交密码、token、cookie、私有数据库或敏感原始样本。测试 fixture、源码投影和浏览器 suitability 均不能代替真实 A1/科学结果。失败和 blocked 必须保留。

不得改 SOURCE.lock、vendor/upstream、schema/auth/store、主控台账或其他包文件。如必须扩展跨包协议，先提交最小接口 diff 给主控裁定，不自行复制/放宽。工具源码以锁定文件 hash 和原函数为准，不因前端反编译可得就宣称商业后台服务实现可得。
