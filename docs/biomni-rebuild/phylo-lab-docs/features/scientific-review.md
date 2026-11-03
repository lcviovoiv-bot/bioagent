# 科学审查

> 让第二个 agent 对已完成的 Biomni 回复进行评审

Scientific Review 会要求一个独立的审查 agent 检查已完成的回复。审查者会寻找科学错误、不受支持的论断、不正确的数据使用、遗漏的局限性，以及证据不支持结论的地方。

## 运行审查

1. 等待 Biomni 完成回复。
2. 在最新回答上选择 **Review**。
3. 保持任务打开或在其他地方继续，审查会在后台运行。
4. 审查结果出现在回答下方时阅读它。要取消进行中的审查，选择 **Stop**。

一个任务同一时间只能运行一个科学审查。当 agent 仍在工作时或没有已完成回答可供评估时，Review 操作不可用。

## 自动审查

在 **Settings → Personalization** 中开启 **Auto scientific review**，可让 Biomni 在一轮对话结束后自行请求审查。该设置标注为 Experimental，在开启前默认关闭。

## 使用审查结果

将审查视为一种批评，而非认证。它可以识别问题并建议修正，但它本身仍由 AI 系统生成。

有用的后续操作包括：

```text theme={null}
Address the review's concerns about the control group and rerun the analysis.
```

```text theme={null}
Which review findings change the conclusion, and which only affect presentation?
```

```text theme={null}
Create a revised report that distinguishes observed results from interpretation.
```

## 重要工作的审查清单

对于临床、监管、安全关键或可发表的工作：

* 检查底层数据和生成的文件；
* 打开并验证引用的来源；
* 确认工具版本、参数和统计假设；
* 独立重现关键计算；以及
* 由合格的人工审查最终结论。

> [!WARNING]
>
> Scientific Review 降低了问题被忽略的概率，但不能替代专家审查或独立验证。
