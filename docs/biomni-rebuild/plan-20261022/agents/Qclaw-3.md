> **本分工已由用户撤销（2026-10-23）**。停止申领、开发、推送与合并；文件锁已释放归主控，已有代码及PR保留。以下为历史任务书。

> 当前UI范围纠正：[43号真实入口核实](../43_UI实际入口与重复派工纠正.md)。QC2旧组件迁移已停发；#220供复用，#222审查自身实际入口。下方旧派工相关前提作为历史保留，不继续照旧执行。

# Qclaw-3 — QC-UI-03

登录与全局视觉迁移，统一Biomni样式。

先读 [33总令](../33_六线并行与BiomniUI迁移.md) 和 [32对话协议](../32_动态对话改造启动令.md)。本任务不是独自在代码库作业，不回退别人的修改。

- owner: Qclaw-3
- branch: `qclaw/bioagent-theme-auth-native-20261023`
- base SHA: `b69a4dd559109f7a1a5df003be5e6f631fbed7f1`
- PR base: `codex/bioagent-dialogue-foundation-20261023`
- 新工作树建议: `D:/Bioserver/agent-worktrees/qclaw-3`；已有1号原工作树继续使用并回执真实路径。
- 申领/运行状态唯一来源: [15](../15_主控审查与派工.json)，配置文档不是开工证明。

## 独占文件

- `src/components/auth/login-panel.tsx`
- `src/app/forgot-password/page.tsx`
- `src/app/globals.css`
- `tests/auth-native-ui.test.tsx`
- `docs/biomni-rebuild/evidence/six-lane-20261023/qclaw-3/`

## 必做与验收

1. 登录/找回密码移除HeroUI依赖，保留原验证、请求、错误、密码可见性/焦点及用户键盘行为；不得修改认证服务、品牌常量或把管理员账号暴露在页面。
2. 全局去掉 @import @heroui/styles 与仅为HeroUI兜底的覆盖，基于既有Biomni/shadcn/Tailwind token统一边框/圆角/字体层级、按钮/输入/状态。背景固定用户指定Codex浅色#FFFFFF/#F9FCFC/#EEF5F5；不得把同名token误用为浅色文字导致不可读。
3. 与QC1/QC2约定使用现有 --background/foreground/card/muted/muted-foreground/border/primary/accent/sidebar 语义，不改公共JS组件。移除全局HeroCSS后的组合联调由主控执行，切勿独自删除package依赖。
4. 在桌面/390宽核查登录、找回密码及前台/后台代表页的contrast、聚焦和overflow；提供前后截图与已测清单。后台私有页面仅按证据与职责实现，不声称取得其私有源码。
5. 不改admin组件、Workbench.tsx、ChatPane、package/lockfile/workflow。旧HeroUI框架绑定测试由主控集中更新；发现外部第三方字体许可不明，用已安装字体fallback，不自动下载。

## 回执与交付

先按33总令模板回执（写明本人编号）；新2/3号在主控确认申领前只读核查，不抢另一个实例的文件。既有1号继续原已授权范围。只在清单内修改，新增文件先登记。共享契约/CI/schema/lockfile由主控，禁止自动安装、调用收费模型、真实资金操作、改生产服务/调度、合并main。

按变更运行必要检查；使用已安装 `node node_modules/tsx/dist/cli.mjs`、`node node_modules/typescript/bin/tsc --noEmit --incremental false`。临时DB先绑定再导入单例，核查继承数据库不变。缺依赖报告，不运行隐式下载。每包提交一个可复审PR（1号继续原PR），给完整head/文件/命令退出码/负例/证据与未验证项。禁止只交清单不做实现，外部证据缺失如实保留blocked部分。

