> **本分工已由用户撤销（2026-10-23）**。停止申领、开发、推送与合并；文件锁已释放归主控，已有代码及PR保留。以下为历史任务书。

> 当前UI范围纠正：[43号真实入口核实](../43_UI实际入口与重复派工纠正.md)。QC2旧组件迁移已停发；#220供复用，#222审查自身实际入口。下方旧派工相关前提作为历史保留，不继续照旧执行。

# Qclaw-1 — QC-DIALOGUE-01R

#220 前端对话收口并移除ChatPane的HeroUI。

先读 [33总令](../33_六线并行与BiomniUI迁移.md) 和 [32对话协议](../32_动态对话改造启动令.md)。本任务不是独自在代码库作业，不回退别人的修改。

- owner: Qclaw-1
- branch: `qclaw/bioagent-dialogue-ui-20261023`
- base SHA: `287e1f8744e1614d8cbff41746d61d38866befef`
- 原PR修正起点: `3cb664afe65c93e1f8576565b7f26f94bdd26438`；继续 #220，不替换别人的分支。
- PR base: `codex/bioagent-dialogue-foundation-20261023`
- 新工作树建议: `D:/Bioserver/agent-worktrees/qclaw-1`；已有1号原工作树继续使用并回执真实路径。
- 申领/运行状态唯一来源: [15](../15_主控审查与派工.json)，配置文档不是开工证明。

## 独占文件

- `src/components/workbench/ChatPane.tsx`
- `src/components/workbench/ClarificationQuestionnaire.tsx`
- `src/lib/agent/stream-client.ts`
- `tests/clarification-questionnaire.test.tsx`
- `tests/clarification-client.test.ts`
- `docs/biomni-rebuild/evidence/dialogue-20261023/qclaw.md`
- `docs/biomni-rebuild/evidence/six-lane-20261023/qclaw-1/`

## 必做与验收

1. 保留#220继续追加，禁止新建重复表单；先整合主控共享commit b69a4dd559109f7a1a5df003be5e6f631fbed7f1。与WB1真实JSON/SSE联调，不以SSR静态渲染冒充点击通过。
2. 每次成功done后GET同步所有澄清卡权威状态（普通文本也做），读取pending/processing/submitted/superseded；未知或processing禁提交，保留处理中反馈，过期立即关闭。
3. 错误线格式采用共用ClarificationError；读取HTTP响应JSON和SSE error.code，processing原id可重试，superseded停止；保留已有message-only错误兼容。
4. 移除 ChatPane 的 @heroui/react 全部导入和HeroUI专用调用，原生语义DOM/仓库已有组件+既有Tailwind/CSS。按钮onPress转onClick且验证禁用/提交/键盘/滚动ref行为，不能只是改导入路径。
5. 交互验收单多选/自定义/必填/双击/失败重试/processing/断线/刷新/切账号与会话/旧响应；长回答不抢滚动。保持真实锁定审批负例，不让问卷触发旧planId锁定。

## 回执与交付

先按33总令模板回执（写明本人编号）；新2/3号在主控确认申领前只读核查，不抢另一个实例的文件。既有1号继续原已授权范围。只在清单内修改，新增文件先登记。共享契约/CI/schema/lockfile由主控，禁止自动安装、调用收费模型、真实资金操作、改生产服务/调度、合并main。

按变更运行必要检查；使用已安装 `node node_modules/tsx/dist/cli.mjs`、`node node_modules/typescript/bin/tsc --noEmit --incremental false`。临时DB先绑定再导入单例，核查继承数据库不变。缺依赖报告，不运行隐式下载。每包提交一个可复审PR（1号继续原PR），给完整head/文件/命令退出码/负例/证据与未验证项。禁止只交清单不做实现，外部证据缺失如实保留blocked部分。

