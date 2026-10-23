# WorkBuddy-4 — WB-ARTIFACT-04

真实产物批量ZIP下载，逐项鉴权与完整性。

先读[36总令](../36_WorkBuddy六包启动令.md)、[35复审](../35_WB123与QC13交付复审.md)。你不是独自在仓库工作，不回退别人修改。

- branch: `workbuddy/bioagent-artifact-archive-20261023`
- base: `b69a4dd559109f7a1a5df003be5e6f631fbed7f1`
- PR base: `codex/bioagent-dialogue-foundation-20261023`

## 独占文件

- `src/lib/agent/runtime/artifact-archive.ts`
- `src/app/api/agent-runs/[id]/artifacts/archive/route.ts`
- `tests/agent-artifact-archive.test.ts`
- `docs/biomni-rebuild/evidence/wb-next6-20261023/workbuddy-4/`

## 必做与验收

1. 新增GET /api/agent-runs/[id]/artifacts/archive?ids=id1,id2。ids必填，1至20个唯一ID，总未压缩字节最多50MiB；过量413、畸形400，不列出他人的对象是否存在。
2. 复用requireLinkedUser/getOwnedArtifact/resolveRunArtifactBytes，对每项run/owner/project和真实bytes/hash检查；任一越权/缺失/损坏整包失败，不返回半个ZIP或跳过失败项。
3. 使用仓库已安装jszip，不安装新依赖。ZIP条目用无路径的稳定安全名，原名只作显示元数据；拒绝Zip Slip/控制字符/重复覆盖。manifest.json记录每个artifactId、safe entry、bytes、sha256、媒体类型，无存储URI/host路径/凭据。
4. 响应附件头安全、private no-store/nosniff；压缩前执行界限检查并二次核对实际字节，防bigint/累计溢出和内存无界。不得把压缩大小当原始限额。
5. 入口级测试解压真实ZIP并核hash；跨owner/project/run、损坏/缺文件、同名、穿越、超界、会话失效均负例。测试用独立临时DB/文件库与哨兵。此包是产物导出，不宣称完整离线科研复现。

## 交付

回执身份编号、实际独占工作树、完整base/head、branch、文件和git status后按36执行；4/5/6新实例主控确认后写入。提交完整SHA、真实命令/退出码、负例、证据与未验证项。1/2/3继续原PR，4/5/6各一个新PR。共享CI/依赖/schema/auth/账务/worker由主控；不得安装、收费调用、写生产、擅自合并。不把helper/fixture/SSR当真实端到端。
