"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_CATEGORY_LABEL,
  FEEDBACK_CONTACT_MAX,
  FEEDBACK_CONTENT_MAX,
  FEEDBACK_STATUS_LABEL,
  type FeedbackCategory,
  type FeedbackStatus,
} from "@/lib/feedback/rules";
import { cn } from "@/lib/utils";
import { T } from "@/lib/i18n";

type HistoryRow = {
  id: string;
  category: string;
  title: string;
  status: string;
  adminNote: string;
  createdAt: string;
};

/**
 * Problem-report sheet, opened from the bottom-left account menu.
 *
 * Submitting files a Feedback row for ops triage; the reporter never edits it
 * afterwards, so the dialog also shows their own recent reports and whatever
 * note an admin left, which is the only feedback loop back to them.
 */
export function FeedbackDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [category, setCategory] = useState<FeedbackCategory>("bug");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [contact, setContact] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [history, setHistory] = useState<HistoryRow[]>([]);

  const loadHistory = useCallback(async () => {
    try {
      const res = await fetch("/api/feedback?take=5");
      if (!res.ok) return;
      const json = (await res.json()) as { feedback?: HistoryRow[] };
      setHistory(Array.isArray(json.feedback) ? json.feedback : []);
    } catch {
      /* history is a nicety; never block submitting */
    }
  }, []);

  // Refresh the history whenever the sheet opens, so a newly added admin note
  // shows up. Closing runs `reset()`, which is why no state is cleared here.
  useEffect(() => {
    if (!open) return;
    void loadHistory();
  }, [open, loadHistory]);

  function reset() {
    setCategory("bug");
    setTitle("");
    setContent("");
    setContact("");
    setError("");
    setDone(false);
  }

  async function submit() {
    setSubmitting(true);
    setError("");
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category, title, content, contact }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(translateError(json.error));
        return;
      }
      reset();
      setDone(true);
      await loadHistory();
    } catch {
      setError("网络异常，请稍后重试");
    } finally {
      setSubmitting(false);
    }
  }

  const canSubmit =
    title.trim().length >= 2 && content.trim().length >= 5 && !submitting;

  const fieldClass =
    "w-full rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground outline-none focus:border-ring";

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle><T>{"问题反馈"}</T></DialogTitle>
          <DialogDescription>
            <T>{"描述你遇到的问题或建议。提交后由运维人员跟进，处理结果会显示在下方记录里。"}</T></DialogDescription>
        </DialogHeader>

        {done ? (
          <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
            <T>{"已提交，感谢反馈。我们会尽快处理。"}</T></p>
        ) : null}

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground"><T>{"类型"}</T></Label>
            <div className="flex flex-wrap gap-2">
              {FEEDBACK_CATEGORIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={category === c}
                  onClick={() => setCategory(c)}
                  className={cn(
                    "rounded-lg border px-3 py-1.5 text-xs transition-colors",
                    category === c
                      ? "border-primary bg-primary/10 font-medium text-foreground"
                      : "border-border bg-card text-muted-foreground hover:bg-muted",
                  )}
                >
                  {FEEDBACK_CATEGORY_LABEL[c]}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="fb-title" className="text-xs text-muted-foreground">
              <T>{"标题"}</T></Label>
            <Input
              id="fb-title"
              className={fieldClass}
              value={title}
              maxLength={120}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="一句话概括问题，例如：拖拽上传 PPT 后没有反应"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="fb-content" className="text-xs text-muted-foreground">
              <T>{"详细描述"}</T></Label>
            <Textarea
              id="fb-content"
              className={cn(fieldClass, "min-h-28")}
              value={content}
              maxLength={FEEDBACK_CONTENT_MAX}
              onChange={(e) => setContent(e.target.value)}
              placeholder="操作步骤、期望结果、实际结果。如有报错信息可一并粘贴。"
            />
            <p className="text-right text-[11px] text-muted-foreground">
              {content.length} / {FEEDBACK_CONTENT_MAX}
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="fb-contact" className="text-xs text-muted-foreground">
              <T>{"联系方式（选填）"}</T></Label>
            <Input
              id="fb-contact"
              className={fieldClass}
              value={contact}
              maxLength={FEEDBACK_CONTACT_MAX}
              onChange={(e) => setContact(e.target.value)}
              placeholder="手机号 / 邮箱，便于我们回访"
            />
          </div>

          {error ? (
            <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>
          ) : null}
        </div>

        {history.length > 0 ? (
          <div className="space-y-2 border-t border-border pt-3">
            <p className="text-xs font-medium text-muted-foreground"><T>{"我的反馈记录"}</T></p>
            <ul className="max-h-40 space-y-1.5 overflow-y-auto">
              {history.map((row) => (
                <li key={row.id} className="rounded-lg bg-muted/60 px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                      {row.title}
                    </span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {FEEDBACK_STATUS_LABEL[row.status as FeedbackStatus] || row.status}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    {new Date(row.createdAt).toLocaleString("zh-CN")}
                    {row.category ? ` · ${FEEDBACK_CATEGORY_LABEL[row.category as FeedbackCategory] || row.category}` : ""}
                  </div>
                  {row.adminNote ? (
                    <div className="mt-1 text-[11px] text-foreground"><T>{"运维回复："}</T>{row.adminNote}</div>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            <T>{"关闭"}</T></Button>
          <Button size="sm" disabled={!canSubmit} onClick={() => void submit()}>
            {submitting ? "提交中…" : "提交反馈"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function translateError(code: string | undefined): string {
  switch (code) {
    case "title_required":
      return "请填写标题（至少 2 个字）";
    case "title_too_long":
      return "标题过长，请精简到 120 字以内";
    case "content_required":
      return "请填写详细描述（至少 5 个字）";
    case "content_too_long":
      return "描述过长，请精简到 4000 字以内";
    case "contact_too_long":
      return "联系方式过长";
    case "category_invalid":
      return "类型无效";
    default:
      return code || "提交失败，请稍后重试";
  }
}
