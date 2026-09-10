"use client";

import { useEffect, useMemo, useState } from "react";
import {
  PERIODIC_ELEMENTS,
  PERIODIC_GROUP_LABELS,
  type PeriodicElement,
} from "@/lib/intake/periodic-table";

const TEAL = "#5bb3b3";
const TEAL_SOFT = "#5bb3b320";

type Props = {
  open: boolean;
  value: string[];
  disabled?: boolean;
  onConfirm: (symbols: string[]) => void;
  onCancel: () => void;
  title?: string;
};

function ElementCell({
  el,
  selected,
  onToggle,
}: {
  el: PeriodicElement;
  selected: boolean;
  onToggle: () => void;
}) {
  if (!el.selectable) {
    return (
      <div
        className="flex h-full min-h-[2.6rem] flex-col justify-between rounded-[3px] bg-[#d8d8d8] px-0.5 py-0.5 text-white"
        aria-disabled
        title={`${el.symbol} 不可选择`}
      >
        <div className="flex items-start justify-between gap-0.5 text-[8px] leading-none opacity-90">
          <span>{el.Z}</span>
          <span className="truncate">{el.nameZh}</span>
        </div>
        <div className="text-center text-[11px] font-semibold leading-none">{el.symbol}</div>
        <div className="truncate text-center text-[7px] leading-none opacity-80">{el.config}</div>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onToggle}
      className={`flex h-full min-h-[2.6rem] w-full flex-col justify-between rounded-[3px] border px-0.5 py-0.5 transition-colors ${
        selected
          ? "border-transparent text-white"
          : "border-[color:var(--el-teal)] bg-white text-[color:var(--el-teal)]"
      }`}
      style={
        {
          "--el-teal": TEAL,
          backgroundColor: selected ? TEAL : undefined,
        } as React.CSSProperties
      }
      aria-pressed={selected}
      title={`${el.symbol} ${el.nameZh}`}
    >
      <div className="flex items-start justify-between gap-0.5 text-[8px] leading-none">
        <span>{el.Z}</span>
        <span className="truncate">{el.nameZh}</span>
      </div>
      <div className="text-center text-[11px] font-semibold leading-none">{el.symbol}</div>
      <div
        className={`truncate text-center text-[7px] leading-none ${
          selected ? "text-white/85" : "text-[color:var(--el-teal)] opacity-80"
        }`}
      >
        {el.config}
      </div>
    </button>
  );
}

function TableGrid({
  elements,
  selected,
  onToggle,
  showGroupHeaders,
  periodLabels,
}: {
  elements: PeriodicElement[];
  selected: Set<string>;
  onToggle: (symbol: string) => void;
  showGroupHeaders?: boolean;
  periodLabels: number[];
}) {
  const byKey = useMemo(() => {
    const m = new Map<string, PeriodicElement>();
    for (const el of elements) m.set(`${el.period}-${el.group}`, el);
    return m;
  }, [elements]);

  return (
    <div className="min-w-[52rem]">
      {showGroupHeaders ? (
        <div className="mb-1 grid grid-cols-[1.25rem_repeat(18,minmax(0,1fr))] gap-0.5">
          <div />
          {PERIODIC_GROUP_LABELS.map((label, i) => (
            <div
              key={`g-${i}`}
              className="rounded-[2px] py-0.5 text-center text-[8px] font-medium text-white"
              style={{ backgroundColor: TEAL }}
            >
              {label}
            </div>
          ))}
        </div>
      ) : null}
      {periodLabels.map((period) => (
        <div
          key={period}
          className="mb-0.5 grid grid-cols-[1.25rem_repeat(18,minmax(0,1fr))] gap-0.5"
        >
          <div
            className="flex items-center justify-center rounded-[2px] text-[10px] font-medium text-white"
            style={{ backgroundColor: TEAL }}
          >
            {period <= 7 ? period : ""}
          </div>
          {Array.from({ length: 18 }, (_, i) => {
            const group = i + 1;
            const el = byKey.get(`${period}-${group}`);
            if (!el) return <div key={`${period}-${group}`} />;
            return (
              <ElementCell
                key={el.symbol}
                el={el}
                selected={selected.has(el.symbol)}
                onToggle={() => onToggle(el.symbol)}
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}

export function PeriodicTablePicker({
  open,
  value,
  disabled,
  onConfirm,
  onCancel,
  title = "具体测试元素",
}: Props) {
  const [draft, setDraft] = useState<string[]>(value);

  useEffect(() => {
    if (open) setDraft(value);
  }, [open, value]);

  const selected = useMemo(() => new Set(draft), [draft]);

  const main = useMemo(
    () => PERIODIC_ELEMENTS.filter((el) => el.period <= 7),
    [],
  );
  const fBlock = useMemo(
    () => PERIODIC_ELEMENTS.filter((el) => el.period === 8 || el.period === 9),
    [],
  );

  function toggle(symbol: string) {
    if (disabled) return;
    setDraft((prev) => {
      const i = prev.indexOf(symbol);
      if (i >= 0) return prev.filter((s) => s !== symbol);
      return [...prev, symbol];
    });
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/45 p-2 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-[56rem] flex-col overflow-hidden rounded-[14px] bg-white shadow-xl"
        style={{ ["--el-teal" as string]: TEAL }}
      >
        <div className="flex items-center justify-between gap-2 border-b border-black/8 px-3 py-2.5">
          <p className="text-[15px] font-semibold text-[#1c1c1e]">{title}</p>
          <div className="flex items-center gap-3 text-[11px] text-[#3a3a3c]">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block size-3.5 rounded-[2px] border bg-white"
                style={{ borderColor: TEAL }}
              />
              可以选择
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block size-3.5 rounded-[2px] bg-[#d8d8d8]" />
              不可选择
            </span>
          </div>
        </div>

        <div className="flex-1 overflow-auto px-2 py-2">
          <TableGrid
            elements={main}
            selected={selected}
            onToggle={toggle}
            showGroupHeaders
            periodLabels={[1, 2, 3, 4, 5, 6, 7]}
          />
          <div className="mt-2" />
          <TableGrid
            elements={fBlock}
            selected={selected}
            onToggle={toggle}
            periodLabels={[8, 9]}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/8 px-3 py-2.5">
          <p className="text-[13px] text-[#3a3a3c]">
            您已选择 <span className="font-semibold tabular-nums">{draft.length}</span> 个元素
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="pressable rounded-[8px] border border-black/20 bg-white px-4 py-1.5 text-[13px] text-[#1c1c1e]"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => onConfirm(draft)}
              className="pressable rounded-[8px] px-4 py-1.5 text-[13px] font-medium text-white"
              style={{ backgroundColor: TEAL }}
            >
              确认
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Compact chips + outline trigger used inside IntakeCard. */
export function ElementPickerField({
  label,
  required,
  bad,
  value,
  quoted,
  onChange,
}: {
  label: React.ReactNode;
  required: boolean;
  bad: boolean;
  value: string[];
  quoted: boolean;
  onChange: (next: string[]) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="mt-3">
      {label}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={quoted}
          onClick={() => setOpen(true)}
          className={`pressable rounded-[8px] border bg-white px-3 py-1.5 text-[13px] font-medium ${
            bad ? "border-[#ff3b30] text-[#ff3b30]" : ""
          }`}
          style={
            bad
              ? undefined
              : { borderColor: TEAL, color: TEAL, backgroundColor: TEAL_SOFT }
          }
        >
          选择元素
        </button>
        {!required ? (
          <span className="text-[11px] text-[#8e8e93]">全元素分析可选填</span>
        ) : null}
      </div>
      {value.length ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {value.map((sym) => (
            <span
              key={sym}
              className="inline-flex items-center rounded-[6px] border px-2 py-0.5 text-[12px] font-medium"
              style={{ borderColor: TEAL, color: TEAL, backgroundColor: TEAL_SOFT }}
            >
              {sym}
            </span>
          ))}
        </div>
      ) : (
        <p className="mt-1.5 text-[12px] text-[#8e8e93]">尚未选择元素</p>
      )}
      <PeriodicTablePicker
        open={open}
        value={value}
        disabled={quoted}
        onCancel={() => setOpen(false)}
        onConfirm={(next) => {
          onChange(next);
          setOpen(false);
        }}
      />
    </div>
  );
}
