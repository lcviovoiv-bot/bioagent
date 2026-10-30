# LLM 配置与运行对齐：第一批

## 已提交代码

- 草稿 PR：https://github.com/lcviovoiv-bot/BioGenius/pull/396
- 精确提交：6cb9d0a1b342f1b11049bb4d1f0affc8c90fc5e8；基于集成候选 0ae087a7，尚未合并 main。
- 三个文件：src/lib/agent/llm-client.ts、tests/llm-client.test.ts、docs/biomni-rebuild/llm-runtime-parameters-20261030.md。
- 新增显式输出上限 LLM_MAX_OUTPUT_TOKENS；兼容协议的显式 LLM_REASONING_EFFORT。非法数值、缺输出上限、Anthropic effort、官方 DeepSeek 禁用 thinking 与 effort 冲突均在 HTTP 前拒绝。
- 默认 model/provider/temperature 不变；Anthropic 默认输出上限仍 8192。供应商拒绝不自动重试或降级，不接受任意参数 JSON 透传。

## 验证与边界

主控轻量合成 HTTP 单测 35/35 通过；独立 change-reviewer 核对三个文件后未发现可操作安全或行为缺陷，未独立重跑测试。重型验证统一天河，作业 7277402，节点 cn6157；源码与依赖 9/9 SHA-256 核对通过，测试结果见本目录后续附录。

没有真实模型调用，没有新增付费资源，没有改变生产配置。环境变量可配置不代表供应商支持该模型/参数；max_tokens 不是完整货币预算，reasoning_effort 在各模型中的含义可能不同。此批不能声称商业 Biomni 完全复现。

## 下一批可推进项

1. 持久化脱敏的生效配置：model、provider、参数、版本/hash 与 run 绑定，绝不保存 key；与现有 A1 policy/账本分工协调后实施。
2. 明确 tokenizer/上下文窗口与输出预算合同，设计会话内压缩；保留系统约束、工具调用配对、项目输入出处及审批边界，先用离线夹具验证，不凭字符截断冒充 12000 token 保留。
3. 确定可用供应商部署后验证能力表和 reasoning 历史要求；商业平台模型别名不直接当公开 API 的 model ID。
4. 结合公开注册任务补全账户/单次运行的原子预算门禁，再进行用户授权预算内的真实测试。禁止以本批参数上限代替费用控制。
5. 使用同输入的对照任务评估科研澄清、工具选择、真实执行结果、耗时与用量；不能用逐字输出相同作为唯一标准。

全部 41 个任务与 1686 工作项保留原验收口径，本批不自动将整项任务标为完成。SSM/KMS、Cloudflare 迁移不是关闭 A1 的首版前置条件；生产保持不切换。

## 天河完成结果

作业 7277402：COMPLETED，exit 0，cn6157，耗时 2 分 7 秒。精确候选 6cb9d0a1 的离线依赖安装、Prisma 生成、43/43 LLM/传输/科研对话回归和完整 TypeScript 检查均通过，无跳过。证据见 llm-parameters-evidence-20261030/results/summary.json 与各日志。这是模拟供应商响应的 ARM64 回归，不是实际模型效果、商业 Biomni 对等或 x86_64 发布验收。
