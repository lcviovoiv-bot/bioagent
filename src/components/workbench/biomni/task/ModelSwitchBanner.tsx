"use client";

import { ArrowLeftRight, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { formatSelect } from "@/lib/i18n/icu-select";
import type { MessageKey } from "@/lib/i18n/messages";
import type { ModelSwitchInfo } from "@/lib/agent/chat-message-view";

/**
 * 模型切换提示条 —— 与 biomni 站点上的 `model-switch-notice` 逐属性对齐。
 *
 * 结构来自站点任务页 chunk（`app/(app)/projects/[projectId]/tasks/[taskId]/page`）里
 * 的 `r3` 组件，原文照抄：
 *
 *   <div role="status" data-testid="model-switch-notice"
 *        className="mb-2 flex items-center gap-3 rounded-lg border border-border
 *                   bg-muted/50 px-3.5 py-2 text-sm">
 *     <ArrowLeftRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
 *     <p className="min-w-0 flex-1">{文案}</p>
 *     <button type="button" aria-label={dismiss} className="…"><X /></button>
 *   </div>
 *
 * 三个容易被"顺手优化"掉的点，都是站点的原样行为，别改：
 *
 * 1. **图标是 `ArrowLeftRight`（双向箭头），不是 `ArrowRightLeft`** —— lucide 里
 *    两个都在，站点用的是前者（模块 11866 的 `d` 路径 `M8 3 4 7l4 4`）。
 * 2. **关闭按钮只调 `onDismiss`，不写任何本地存储** —— 站点没有"不再提示"，
 *    也没有 localStorage；刷新后重新出现是预期行为（详见 `model-switch-notice.ts`）。
 * 3. **`mb-2` 在内、横向留白在外** —— 站点的 composer 栈容器自己带 `px-8`，
 *    所以组件本身没有横向 margin。本仓的 composer 栈没有那层 padding，
 *    由调用方像 `QuotaBanner` 一样传 `className="mx-8"` 补上，组件类名保持原样。
 */
const MODEL_SWITCH_TEXT_KEY: Record<ModelSwitchInfo["reason"], MessageKey> = {
  capacity: "modelSwitch.capacity",
  context: "modelSwitch.context",
  safety: "modelSwitch.safety",
  unusableResponse: "modelSwitch.unusableResponse",
  other: "modelSwitch.other",
};

export function ModelSwitchBanner({
  modelSwitch,
  onDismiss,
  className,
}: {
  modelSwitch: ModelSwitchInfo;
  onDismiss: () => void;
  className?: string;
}) {
  const { t } = useI18n();
  // `scope` 是 ICU select：session 档说"余下部分由它继续"，turn 档说"这一轮改由它重试"。
  const text = formatSelect(t(MODEL_SWITCH_TEXT_KEY[modelSwitch.reason]), {
    from: modelSwitch.from,
    to: modelSwitch.to,
    scope: modelSwitch.scope,
  });
  return (
    <div
      role="status"
      data-testid="model-switch-notice"
      className={cn(
        "mb-2 flex items-center gap-3 rounded-lg border border-border bg-muted/50 px-3.5 py-2 text-sm",
        className,
      )}
    >
      <ArrowLeftRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <p className="min-w-0 flex-1">{text}</p>
      <button
        type="button"
        className="-mr-1 shrink-0 rounded-sm p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
        onClick={onDismiss}
        aria-label={t("modelSwitch.dismiss")}
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
