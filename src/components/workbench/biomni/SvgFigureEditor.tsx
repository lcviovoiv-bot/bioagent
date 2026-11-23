"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import {
  applyPresentation,
  isEditableSvgTarget,
  readFigureCaption,
  readPresentation,
  selectionKindForTag,
  serializeSvgElement,
  translateElement,
  writeFigureCaption,
  type SvgPresentation,
  type SvgSelectionKind,
} from "@/lib/biomni/svg-figure-edit";

export type SvgFigureEditorHandle = {
  /** Serialize the live SVG (includes unsaved edits). */
  currentMarkup: () => string | null;
  /** Commit live DOM back through onMarkupChange. */
  save: () => string | null;
};

type Props = {
  markup: string;
  editing: boolean;
  className?: string;
  onMarkupChange: (next: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
};

/**
 * Interactive SVG surface for Biomni-style figure polish.
 * Preview mode is inert; edit mode selects text/shapes for the side panel.
 */
export const SvgFigureEditor = forwardRef<SvgFigureEditorHandle, Props>(function SvgFigureEditor(
  { markup, editing, className, onMarkupChange, onDirtyChange },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<Element | null>(null);
  const dragRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const [selectionKind, setSelectionKind] = useState<SvgSelectionKind | null>(null);
  const [presentation, setPresentation] = useState<SvgPresentation | null>(null);
  /** 图注是唯一「不选中任何元素也能写」的字段，所以它有自己的 state。 */
  const [caption, setCaption] = useState("");
  const captionSeeded = useRef<string | null>(null);

  function injectMarkup(next: string) {
    const host = hostRef.current;
    if (!host) return;
    host.innerHTML = next;
    const svg = host.querySelector("svg");
    if (svg) {
      svg.setAttribute("role", "img");
      svg.style.maxWidth = "100%";
      svg.style.maxHeight = "100%";
      svg.style.height = "auto";
      svg.style.display = "block";
    }
    selectedRef.current = null;
    setSelectionKind(null);
    setPresentation(null);
  }

  // Load markup when the source file changes. While editing, keep the live DOM
  // so Save / drag / property edits are not wiped by a parent remount.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    if (editing && host.querySelector("svg")) return;
    injectMarkup(markup);
  }, [markup, editing]);

  useEffect(() => {
    if (!editing) {
      selectedRef.current = null;
      setSelectionKind(null);
      setPresentation(null);
      const host = hostRef.current;
      if (host) clearSelectionOutline(host);
    }
  }, [editing]);

  function serializeLive(): string | null {
    const host = hostRef.current;
    const svg = host?.querySelector("svg");
    if (!(svg instanceof SVGSVGElement)) return null;
    const marked = svg.querySelectorAll("[data-bio-svg-selected]");
    marked.forEach((node) => node.removeAttribute("data-bio-svg-selected"));
    const next = serializeSvgElement(svg);
    if (selectedRef.current?.isConnected) {
      selectedRef.current.setAttribute("data-bio-svg-selected", "1");
    }
    return next;
  }

  function commitMarkup(): string | null {
    const next = serializeLive();
    if (next == null) return null;
    onMarkupChange(next);
    onDirtyChange?.(false);
    return next;
  }

  useImperativeHandle(ref, () => ({
    currentMarkup: serializeLive,
    save: commitMarkup,
  }));

  // 进入编辑态时把图里已有的图注回读进输入框；保存导致 markup 变化时不覆盖
  // 用户正在敲的文字（否则每次保存都会把输入框改成硬换行版本）。
  useEffect(() => {
    if (!editing) {
      captionSeeded.current = null;
      return;
    }
    if (captionSeeded.current === "edit") return;
    captionSeeded.current = "edit";
    setCaption(readFigureCaption(hostRef.current?.querySelector("svg")));
  }, [editing, markup]);

  function applyCaption(next: string) {
    const svg = hostRef.current?.querySelector("svg");
    if (!(svg instanceof SVGSVGElement)) return;
    if (!writeFigureCaption(svg, next)) return;
    setCaption(next);
    onDirtyChange?.(true);
  }

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const onPointerDown = (event: PointerEvent) => {
      if (!editing) return;
      const target = closestEditable(event.target);
      if (!target) {
        clearSelection(host);
        return;
      }
      event.preventDefault();
      selectElement(host, target);
      dragRef.current = { x: event.clientX, y: event.clientY, moved: false };
      try {
        host.setPointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!editing || !dragRef.current || !selectedRef.current) return;
      const dx = event.clientX - dragRef.current.x;
      const dy = event.clientY - dragRef.current.y;
      if (!dragRef.current.moved && Math.hypot(dx, dy) < 2) return;
      dragRef.current.moved = true;
      dragRef.current.x = event.clientX;
      dragRef.current.y = event.clientY;
      translateElement(selectedRef.current, dx, dy);
      onDirtyChange?.(true);
    };

    const onPointerUp = () => {
      dragRef.current = null;
    };

    host.addEventListener("pointerdown", onPointerDown);
    host.addEventListener("pointermove", onPointerMove);
    host.addEventListener("pointerup", onPointerUp);
    host.addEventListener("pointercancel", onPointerUp);
    return () => {
      host.removeEventListener("pointerdown", onPointerDown);
      host.removeEventListener("pointermove", onPointerMove);
      host.removeEventListener("pointerup", onPointerUp);
      host.removeEventListener("pointercancel", onPointerUp);
    };
  }, [editing, onDirtyChange]);

  function closestEditable(target: EventTarget | null): Element | null {
    let node: Element | null = target instanceof Element ? target : null;
    while (node && node !== hostRef.current) {
      if (isEditableSvgTarget(node)) return node;
      node = node.parentElement;
    }
    return null;
  }

  function clearSelection(host: HTMLDivElement) {
    selectedRef.current = null;
    setSelectionKind(null);
    setPresentation(null);
    clearSelectionOutline(host);
  }

  function selectElement(host: HTMLDivElement, el: Element) {
    selectedRef.current = el;
    clearSelectionOutline(host);
    el.setAttribute("data-bio-svg-selected", "1");
    setSelectionKind(selectionKindForTag(el.tagName));
    setPresentation(readPresentation(el));
  }

  function patchSelected(patch: Partial<SvgPresentation>) {
    const el = selectedRef.current;
    if (!el) return;
    applyPresentation(el, patch);
    setPresentation(readPresentation(el));
    onDirtyChange?.(true);
    el.setAttribute("data-bio-svg-selected", "1");
  }

  return (
    <div className={cn("flex h-full min-h-0 w-full", className)}>
      {editing ? (
        <SvgEditSidebar
          kind={selectionKind}
          presentation={presentation}
          caption={caption}
          onCaptionChange={applyCaption}
          onPatch={patchSelected}
          onSave={() => {
            commitMarkup();
          }}
        />
      ) : null}
      <div
        ref={hostRef}
        data-svg-figure-editor={editing ? "edit" : "preview"}
        className={cn(
          "min-h-0 min-w-0 flex-1 overflow-auto rounded-md border border-border bg-background p-3 shadow-sm",
          editing &&
            "cursor-crosshair [&_[data-bio-svg-selected]]:outline [&_[data-bio-svg-selected]]:outline-2 [&_[data-bio-svg-selected]]:outline-primary",
        )}
      />
    </div>
  );
});

function clearSelectionOutline(host: HTMLElement) {
  host.querySelectorAll("[data-bio-svg-selected]").forEach((node) => {
    node.removeAttribute("data-bio-svg-selected");
  });
}

function SvgEditSidebar({
  kind,
  presentation,
  caption,
  onCaptionChange,
  onPatch,
  onSave,
}: {
  kind: SvgSelectionKind | null;
  presentation: SvgPresentation | null;
  caption: string;
  onCaptionChange: (next: string) => void;
  onPatch: (patch: Partial<SvgPresentation>) => void;
  onSave: () => void;
}) {
  const { t } = useI18n();
  const field =
    "mt-1 h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40";

  return (
    <div className="flex w-[240px] flex-shrink-0 flex-col border-r border-border bg-sidebar">
      <div className="flex h-11 flex-shrink-0 items-center justify-between gap-2 border-b border-border px-2">
        <button
          type="button"
          onClick={onSave}
          className="inline-flex h-7 items-center rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
        >
          {t("common.save")}
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {/* 图注：不需要先选中任何元素，打开「编辑图注」就能写。 */}
        <div className="space-y-1">
          <label className="block text-xs text-muted-foreground">
            {t("panel.caption")}
            <textarea
              data-caption-input="1"
              value={caption}
              onChange={(e) => onCaptionChange(e.target.value)}
              placeholder={t("panel.captionPlaceholder")}
              rows={4}
              className="mt-1 w-full resize-y rounded-md border border-input bg-background px-2 py-1.5 text-xs leading-relaxed text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
            />
          </label>
          <div className="flex items-start justify-between gap-2">
            <p className="text-[11px] leading-snug text-muted-foreground">{t("panel.captionHint")}</p>
            {caption.trim() ? (
              <button
                type="button"
                onClick={() => onCaptionChange("")}
                className="flex-shrink-0 text-[11px] text-muted-foreground underline underline-offset-4 transition-colors hover:text-foreground"
              >
                {t("panel.captionClear")}
              </button>
            ) : null}
          </div>
        </div>
        <div className="h-px bg-border" />
        {!presentation || !kind || kind === "other" ? (
          <p className="text-xs leading-relaxed text-muted-foreground">{t("panel.annotateHint")}</p>
        ) : (
          <>
            {kind === "text" ? (
              <>
                {presentation.editableText ? (
                  <label className="block text-xs text-muted-foreground">
                    {t("panel.svgText")}
                    <input
                      className={field}
                      value={presentation.text}
                      onChange={(e) => onPatch({ text: e.target.value })}
                    />
                  </label>
                ) : (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {t("panel.svgTextAsShape")}
                  </p>
                )}
                <label className="block text-xs text-muted-foreground">
                  {t("panel.svgSize")}
                  <input
                    className={field}
                    value={presentation.fontSize}
                    placeholder="12"
                    onChange={(e) => onPatch({ fontSize: e.target.value })}
                  />
                </label>
                <label className="block text-xs text-muted-foreground">
                  {t("panel.svgColor")}
                  <input
                    type="color"
                    className="mt-1 h-8 w-full cursor-pointer rounded-md border border-input bg-background p-1"
                    value={toColorInput(presentation.fill)}
                    onChange={(e) => onPatch({ fill: e.target.value })}
                  />
                </label>
              </>
            ) : (
              <>
                <label className="block text-xs text-muted-foreground">
                  {t("panel.svgFill")}
                  <input
                    type="color"
                    className="mt-1 h-8 w-full cursor-pointer rounded-md border border-input bg-background p-1"
                    value={toColorInput(presentation.fill || "#ffffff")}
                    onChange={(e) => onPatch({ fill: e.target.value })}
                  />
                </label>
                <label className="block text-xs text-muted-foreground">
                  {t("panel.svgStroke")}
                  <input
                    type="color"
                    className="mt-1 h-8 w-full cursor-pointer rounded-md border border-input bg-background p-1"
                    value={toColorInput(presentation.stroke || "#000000")}
                    onChange={(e) => onPatch({ stroke: e.target.value })}
                  />
                </label>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function toColorInput(value: string): string {
  const hex = value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(hex)) return hex;
  if (/^#[0-9a-fA-F]{3}$/.test(hex)) {
    const r = hex[1];
    const g = hex[2];
    const b = hex[3];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  if (/^(none|transparent)$/i.test(hex)) return "#ffffff";
  return "#000000";
}
