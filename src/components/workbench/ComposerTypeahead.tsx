"use client";

import { useCallback, useEffect, useMemo, useState, type KeyboardEvent, type RefObject } from "react";
import { Globe2, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import {
  COMPOSER_RESOURCES,
  resourceKindLabel,
  resourceSectionLabel,
  type ComposerResourceKind,
  type ComposerResourceSection,
} from "@/lib/biomni/composer-resources";
import {
  applyComposerTypeaheadSelection,
  atomicMentionDeletion,
  detectComposerTrigger,
  filterComposerTypeahead,
  insertComposerTrigger,
  type ComposerTrigger,
  type ComposerTriggerChar,
  type ComposerTypeaheadItem,
} from "@/lib/biomni/composer-typeahead";

const RESOURCE_SECTIONS: ComposerResourceSection[] = ["all", "database", "tool", "package"];

type Props = {
  open: boolean;
  items: ComposerTypeaheadItem[];
  activeIndex: number;
  kind: ComposerTrigger["kind"] | null;
  resourceSection: ComposerResourceSection;
  onResourceSectionChange: (section: ComposerResourceSection) => void;
  onHover: (index: number) => void;
  onSelect: (item: ComposerTypeaheadItem) => void;
  onBrowse?: () => void;
  /** Prefer opening above when the composer sits at the bottom of the viewport. */
  side?: "up" | "down";
};

/** Floating suggestion list for composer `@`/`#` resources and `+`/`*` skills. */
export function ComposerTypeahead({
  open,
  items,
  activeIndex,
  kind,
  resourceSection,
  onResourceSectionChange,
  onHover,
  onSelect,
  onBrowse,
  side = "up",
}: Props) {
  const { locale } = useI18n();
  const english = locale === "en";
  if (!open || !kind) return null;

  const title = kind === "resource"
    ? english ? "Resources" : "资源"
    : english ? "Skills" : "技能";
  const browseLabel = kind === "resource"
    ? english ? "Open resources page" : "打开资源页"
    : english ? "Open skills page" : "打开技能页";

  return (
    <div
      role="listbox"
      aria-label={title}
      data-testid="composer-typeahead"
      data-kind={kind}
      className={cn(
        "absolute left-2 right-2 z-40 max-h-64 overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg",
        side === "up" ? "bottom-full mb-1" : "top-full mt-1",
      )}
    >
      <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">{title}</div>
      {kind === "resource" ? (
        <div
          role="tablist"
          aria-label={english ? "Resource sections" : "资源分类"}
          data-testid="composer-typeahead-sections"
          className="mb-0.5 flex flex-wrap gap-1 px-1"
        >
          {RESOURCE_SECTIONS.map((section) => (
            <button
              key={section}
              type="button"
              role="tab"
              aria-selected={resourceSection === section}
              data-section={section}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onResourceSectionChange(section)}
              className={cn(
                "rounded-md border px-1.5 py-0.5 text-[10px] transition-colors",
                resourceSection === section
                  ? "border-primary/40 bg-accent text-foreground"
                  : "border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              )}
            >
              {resourceSectionLabel(section, english)}
            </button>
          ))}
        </div>
      ) : null}
      {items.length === 0 ? (
        <div className="px-2 py-3 text-xs text-muted-foreground">
          {english ? "No matches" : "无匹配项"}
        </div>
      ) : (
        items.map((item, index) => (
          <button
            key={`${item.kind}-${item.id}`}
            type="button"
            role="option"
            aria-selected={index === activeIndex}
            data-testid="composer-typeahead-item"
            data-active={index === activeIndex ? "true" : "false"}
            onMouseEnter={() => onHover(index)}
            onMouseDown={(event) => {
              event.preventDefault();
              onSelect(item);
            }}
            className={cn(
              "flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
              index === activeIndex ? "bg-accent text-accent-foreground" : "hover:bg-muted/60",
            )}
          >
            {item.kind === "skill"
              ? <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              : <Globe2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-foreground">{item.label}</span>
              <span className="line-clamp-2 text-[10px] leading-snug text-muted-foreground">{item.description}</span>
            </span>
            {item.badge ? (
              <span className="shrink-0 rounded border border-border px-1 py-0.5 text-[9px] text-muted-foreground">
                {item.kind === "resource"
                  ? resourceKindLabel(item.badge as ComposerResourceKind, english)
                  : item.badge}
              </span>
            ) : null}
          </button>
        ))
      )}
      {onBrowse ? (
        <button
          type="button"
          data-testid="composer-typeahead-browse"
          onMouseDown={(event) => {
            event.preventDefault();
            onBrowse();
          }}
          className="mt-0.5 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
        >
          {browseLabel}
        </button>
      ) : null}
    </div>
  );
}

/** Textarea or archive-style contenteditable used by task/new composers. */
export type ComposerFieldElement = HTMLTextAreaElement | HTMLDivElement;

function isTextarea(el: ComposerFieldElement): el is HTMLTextAreaElement {
  // Prefer tagName: jsdom harnesses may omit the HTMLTextAreaElement global.
  return el.tagName === "TEXTAREA";
}

/** True when there is no selected range, i.e. Backspace would delete one unit. */
function isCaretCollapsed(el: ComposerFieldElement): boolean {
  if (isTextarea(el)) return (el.selectionStart ?? 0) === (el.selectionEnd ?? 0);
  const selection = el.ownerDocument.defaultView?.getSelection();
  return !selection || selection.isCollapsed;
}

/** Plain-text caret offset inside a textarea or text-only contenteditable. */
export function getComposerFieldCaret(el: ComposerFieldElement): number {
  if (isTextarea(el)) return el.selectionStart ?? (el.value?.length ?? 0);
  const selection = el.ownerDocument.defaultView?.getSelection();
  if (!selection || selection.rangeCount === 0) return (el.textContent ?? "").length;
  const range = selection.getRangeAt(0);
  if (!el.contains(range.endContainer)) return (el.textContent ?? "").length;
  const prefix = range.cloneRange();
  prefix.selectNodeContents(el);
  prefix.setEnd(range.endContainer, range.endOffset);
  return prefix.toString().length;
}

/** Place the caret at a plain-text offset (textarea or contenteditable). */
export function setComposerFieldCaret(el: ComposerFieldElement, offset: number): void {
  if (isTextarea(el)) {
    el.focus();
    el.setSelectionRange(offset, offset);
    return;
  }
  el.focus();
  const doc = el.ownerDocument;
  const selection = doc.defaultView?.getSelection();
  if (!selection) return;
  const target = Math.max(0, offset);
  // Plain-text composers stay as a single text node (textContent writes).
  const textNode = el.firstChild && el.firstChild.nodeType === 3 ? el.firstChild : null;
  const range = doc.createRange();
  if (textNode) {
    range.setStart(textNode, Math.min(target, textNode.textContent?.length ?? 0));
    range.collapse(true);
  } else {
    range.selectNodeContents(el);
    range.collapse(target > 0 ? false : true);
  }
  selection.removeAllRanges();
  selection.addRange(range);
}

type UseComposerTypeaheadArgs = {
  value: string;
  onChange: (value: string) => void;
  /** @deprecated prefer inputRef; kept for call sites still naming textareaRef. */
  textareaRef?: RefObject<ComposerFieldElement | null>;
  inputRef?: RefObject<ComposerFieldElement | null>;
  onAttachSkill?: (skill: { id: string; name: string }) => void;
  onNavigate?: (href: string) => void;
  disabled?: boolean;
  /** Prefer opening above the field (task composers sit at the bottom). */
  side?: "up" | "down";
};

/**
 * Hook that drives composer typeahead from a controlled plain-text field
 * (textarea or contenteditable). Call `onTextareaKeyDown` before send-on-Enter.
 */
export function useComposerTypeahead({
  value,
  onChange,
  textareaRef,
  inputRef,
  onAttachSkill,
  onNavigate,
  disabled = false,
  side = "up",
}: UseComposerTypeaheadArgs) {
  const fieldRef = inputRef ?? textareaRef;
  if (!fieldRef) {
    throw new Error("useComposerTypeahead requires inputRef or textareaRef");
  }
  const { locale } = useI18n();
  const english = locale === "en";
  const [caret, setCaret] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [resourceSection, setResourceSection] = useState<ComposerResourceSection>("all");
  /** Canonical names the menu can insert; only those become atomic tokens. */
  const mentionLabels = useMemo(() => COMPOSER_RESOURCES.map((resource) => resource.name), []);

  const syncCaret = useCallback((position?: number) => {
    if (typeof position === "number") {
      setCaret(position);
      return;
    }
    const el = fieldRef.current;
    if (!el) return;
    setCaret(getComposerFieldCaret(el));
  }, [fieldRef]);

  useEffect(() => {
    setDismissed(false);
  }, [value]);

  useEffect(() => {
    setCaret((current) => Math.min(current, value.length));
  }, [value.length]);

  const trigger = useMemo(() => {
    if (disabled || dismissed) return null;
    const el = fieldRef.current;
    const live = el ? getComposerFieldCaret(el) : undefined;
    const at = typeof live === "number" ? live : caret;
    return detectComposerTrigger(value, at);
  }, [caret, disabled, dismissed, fieldRef, value]);

  useEffect(() => {
    setResourceSection("all");
  }, [trigger?.kind, trigger?.start]);

  const items = useMemo(
    () => (trigger ? filterComposerTypeahead(trigger, english, 10, resourceSection) : []),
    [english, resourceSection, trigger],
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [trigger?.kind, trigger?.query, trigger?.start, resourceSection]);

  const open = Boolean(trigger);

  const selectItem = useCallback((item: ComposerTypeaheadItem) => {
    if (!trigger) return;
    if (trigger.kind === "skill") {
      onAttachSkill?.({ id: item.id, name: item.name });
    }
    const next = applyComposerTypeaheadSelection(value, trigger, item);
    onChange(next.value);
    setDismissed(true);
    requestAnimationFrame(() => {
      const el = fieldRef.current;
      if (!el) return;
      setComposerFieldCaret(el, next.caret);
      setCaret(next.caret);
    });
  }, [fieldRef, onAttachSkill, onChange, trigger, value]);

  const browse = useCallback(() => {
    if (!trigger) return;
    setDismissed(true);
    onNavigate?.(trigger.kind === "resource" ? "/capabilities" : "/skills");
  }, [onNavigate, trigger]);

  const onTextareaKeyDown = useCallback((event: KeyboardEvent<ComposerFieldElement>) => {
    syncCaret();
    // Atomic mention: one Backspace removes `@UniProt ` whole. Checked before the
    // `open` guard, because the menu is closed by the time the token is sitting
    // in the field — that is exactly when the user deletes it.
    if (event.key === "Backspace" && !event.shiftKey) {
      const el = fieldRef.current;
      if (el && isCaretCollapsed(el)) {
        const at = getComposerFieldCaret(el);
        const hit = atomicMentionDeletion(value, at, mentionLabels);
        if (hit) {
          event.preventDefault();
          const next = `${value.slice(0, hit.from)}${value.slice(hit.to)}`;
          onChange(next);
          requestAnimationFrame(() => {
            const node = fieldRef.current;
            if (!node) return;
            setComposerFieldCaret(node, hit.from);
            setCaret(hit.from);
          });
          return true;
        }
      }
    }
    if (!open) return false;
    if (event.key === "Escape") {
      event.preventDefault();
      setDismissed(true);
      return true;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (items.length) setActiveIndex((index) => (index + 1) % items.length);
      return true;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (items.length) setActiveIndex((index) => (index - 1 + items.length) % items.length);
      return true;
    }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      if (items[activeIndex]) {
        event.preventDefault();
        selectItem(items[activeIndex]);
        return true;
      }
    }
    if (event.key === "Tab" && items[activeIndex]) {
      event.preventDefault();
      selectItem(items[activeIndex]);
      return true;
    }
    return false;
  }, [activeIndex, items, mentionLabels, onChange, open, selectItem, syncCaret, value]);

  const focusComposerTrigger = useCallback((char: ComposerTriggerChar) => {
    const el = fieldRef.current;
    const at = el ? getComposerFieldCaret(el) : caret;
    const next = insertComposerTrigger(value, at, char);
    onChange(next.value);
    setDismissed(false);
    requestAnimationFrame(() => {
      if (!el) return;
      setComposerFieldCaret(el, next.caret);
      setCaret(next.caret);
    });
  }, [caret, fieldRef, onChange, value]);

  const typeaheadProps = {
    open,
    items,
    activeIndex,
    kind: trigger?.kind ?? null,
    resourceSection,
    onResourceSectionChange: setResourceSection,
    onHover: setActiveIndex,
    onSelect: selectItem,
    onBrowse: onNavigate ? browse : undefined,
    side,
  };

  return {
    typeaheadProps,
    onTextareaKeyDown,
    syncCaret,
    focusComposerTrigger,
    trigger,
    open,
  };
}
