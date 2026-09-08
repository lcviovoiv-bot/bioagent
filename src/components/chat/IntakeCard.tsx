"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { SerializedIntakeSession } from "@/lib/intake/session";
import type { IntakeAnswers, IntakeField, IntakeUploadMeta } from "@/lib/intake/types";
import { priceIntakeAnswers, serializeIntakePricing } from "@/lib/intake/pricing";
import { yuanLabel } from "@/lib/format";
import type { ChatCard } from "@/lib/agent/engine";

type Props = {
  session: SerializedIntakeSession;
  onAction: (t: string) => void;
  onCards: (reply: string, cards: ChatCard[]) => void;
};

function Chip({
  active,
  label,
  image,
  priceFen,
  onClick,
}: {
  active: boolean;
  label: string;
  image?: string;
  priceFen?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`pressable inline-flex items-center gap-2 rounded-[10px] border px-2.5 py-1.5 text-left text-[13px] leading-snug transition-colors ${
        active
          ? "border-[#007aff] bg-[#007aff]/10 font-medium text-[#007aff]"
          : "border-black/15 bg-white text-[#1c1c1e]"
      }`}
    >
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt="" className="size-7 rounded-full object-cover" />
      ) : null}
      <span>{label}</span>
      {typeof priceFen === "number" && priceFen > 0 ? (
        <span className={`tabular-nums ${active ? "text-[#007aff]" : "text-[#8e8e93]"}`}>
          +{yuanLabel(priceFen)}
        </span>
      ) : null}
    </button>
  );
}

export function IntakeCard({ session: initial, onAction, onCards }: Props) {
  const [session, setSession] = useState(initial);
  const [answers, setAnswers] = useState<IntakeAnswers>(initial.answers);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [uploadMsg, setUploadMsg] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const uploadFieldRef = useRef("references");
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setSession(initial);
    setAnswers(initial.answers);
  }, [initial.id, initial.status]);

  const missingSet = useMemo(() => new Set(session.missing), [session.missing]);
  const schema = session.schema;
  const quoted = session.status === "quoted";
  const livePricing = useMemo(() => {
    const base = session.test?.priceFen ?? schema.pricing?.baseFen ?? 0;
    return serializeIntakePricing(priceIntakeAnswers(schema, answers, base));
  }, [schema, answers, session.test?.priceFen]);

  function setField(field: IntakeField, value: unknown) {
    setAnswers((prev) => {
      const next = { ...prev, [field.id]: value };
      scheduleSave(next);
      return next;
    });
    setError("");
  }

  function scheduleSave(next: IntakeAnswers) {
    if (quoted) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      void persist(next);
    }, 450);
  }

  async function persist(next: IntakeAnswers) {
    setSaving(true);
    try {
      const res = await fetch("/api/intake/update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: session.id, answers: next }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "保存失败");
      setSession(data.session);
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  async function onUpload(file: File) {
    setUploading(true);
    setUploadMsg("");
    setError("");
    try {
      const fd = new FormData();
      fd.set("sessionId", session.id);
      fd.set("fieldId", uploadFieldRef.current);
      fd.set("file", file);
      const res = await fetch("/api/intake/upload", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "上传失败");
      setSession(data.session);
      setAnswers(data.session.answers);
      setUploadMsg(`已上传 ${data.file.name}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "上传失败");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function submit() {
    setSubmitting(true);
    setError("");
    try {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      const res = await fetch("/api/intake/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: session.id, answers }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "提交失败");
      setSession(data.session);
      setAnswers(data.session.answers);
      onCards(data.reply || "已生成报价", data.cards || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "提交失败");
    } finally {
      setSubmitting(false);
    }
  }

  function toggleMulti(field: IntakeField, value: string) {
    const cur = Array.isArray(answers[field.id]) ? ([...(answers[field.id] as string[])]) : [];
    const idx = cur.indexOf(value);
    if (idx >= 0) cur.splice(idx, 1);
    else cur.push(value);
    setField(field, cur);
  }

  function renderField(field: IntakeField) {
    const required = Boolean(field.required);
    const bad = missingSet.has(field.id);
    const label = (
      <div className="mb-1.5 flex flex-wrap items-center gap-2">
        <p className="text-[14px] font-semibold text-[#1c1c1e]">
          {required && <span className="mr-0.5 text-[#ff9500]">*</span>}
          {field.label}
          {field.hint ? <span className="ml-1 text-[12px] font-normal text-[#8e8e93]">【{field.hint}】</span> : null}
        </p>
        {field.help ? (
          <button
            type="button"
            className="pressable rounded-full bg-[#007aff] px-2 py-0.5 text-[11px] font-medium text-white"
            onClick={() => onAction(field.help || "")}
          >
            填写帮助
          </button>
        ) : null}
      </div>
    );

    if (field.type === "text" || field.type === "number") {
      return (
        <div key={field.id} className="mt-3">
          {label}
          <input
            type={field.type === "number" ? "number" : "text"}
            disabled={quoted}
            value={String(answers[field.id] ?? "")}
            placeholder={field.placeholder}
            onChange={(e) =>
              setField(
                field,
                field.type === "number" ? (e.target.value === "" ? "" : Number(e.target.value)) : e.target.value,
              )
            }
            className={`w-full rounded-[10px] border bg-white px-3 py-2 text-[15px] outline-none ${
              bad ? "border-[#ff3b30]" : "border-black/15"
            }`}
          />
        </div>
      );
    }

    if (field.type === "textarea") {
      return (
        <div key={field.id} className="mt-3">
          {label}
          <textarea
            disabled={quoted}
            rows={3}
            value={String(answers[field.id] ?? "")}
            placeholder={field.placeholder}
            onChange={(e) => setField(field, e.target.value)}
            className={`w-full resize-y rounded-[10px] border bg-white px-3 py-2 text-[15px] outline-none ${
              bad ? "border-[#ff3b30]" : "border-black/15"
            }`}
          />
        </div>
      );
    }

    if (field.type === "single") {
      const cur = String(answers[field.id] ?? "");
      return (
        <div key={field.id} className="mt-3">
          {label}
          <div className="flex flex-wrap gap-2">
            {(field.options || []).map((o) => (
              <Chip
                key={o.value}
                active={cur === o.value}
                label={o.label}
                image={o.image}
                priceFen={o.priceFen}
                onClick={() => !quoted && setField(field, o.value)}
              />
            ))}
          </div>
        </div>
      );
    }

    if (field.type === "multi") {
      const cur = Array.isArray(answers[field.id]) ? (answers[field.id] as string[]) : [];
      return (
        <div key={field.id} className="mt-3">
          {label}
          <div className="flex flex-wrap gap-2">
            {(field.options || []).map((o) => (
              <Chip
                key={o.value}
                active={cur.includes(o.value)}
                label={o.label}
                image={o.image}
                priceFen={o.priceFen}
                onClick={() => !quoted && toggleMulti(field, o.value)}
              />
            ))}
          </div>
        </div>
      );
    }

    if (field.type === "upload") {
      const files = Array.isArray(answers[field.id]) ? (answers[field.id] as IntakeUploadMeta[]) : [];
      return (
        <div key={field.id} className="mt-3">
          {label}
          {field.placeholder ? <p className="mb-2 text-[12px] leading-relaxed text-[#8e8e93]">{field.placeholder}</p> : null}
          <div className={`rounded-[12px] border bg-[#fafafa] p-3 ${bad ? "border-[#ff3b30]" : "border-black/15"}`}>
            <p className="text-[12px] text-[#ff9500]">
              为了帮助您获得满意的结果，请尽可能提供参考图片（可复制或上传）！
            </p>
            <p className="mt-2 text-[13px] font-semibold">SEM形貌参考图：</p>
            <p className="text-[13px] font-semibold">能谱点扫/线扫参考图：</p>
            <ul className="mt-2 space-y-1">
              {files.map((f) => (
                <li key={f.id} className="truncate text-[13px] text-[#007aff]">
                  <a href={f.url} target="_blank" rel="noreferrer">
                    {f.name}
                  </a>
                  <span className="ml-2 text-[11px] text-[#8e8e93]">{Math.round(f.size / 1024)} KB</span>
                </li>
              ))}
              {!files.length && !uploading && <li className="text-[13px] text-[#8e8e93]">尚未上传文件</li>}
              {uploading && <li className="text-[13px] text-[#8e8e93]">上传中…</li>}
            </ul>
            {!quoted && (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  className="pressable rounded-full"
                  disabled={uploading}
                  onClick={() => {
                    uploadFieldRef.current = field.id;
                    fileRef.current?.click();
                  }}
                >
                  {uploading ? "上传中…" : "上传图片/PDF/Word"}
                </Button>
              </div>
            )}
            {uploadMsg && <p className="mt-2 text-[12px] text-[#34c759]">{uploadMsg}</p>}
          </div>
        </div>
      );
    }

    return null;
  }

  return (
    <div className="max-h-[70vh] overflow-y-auto rounded-[18px] bg-white p-4 shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[17px] font-semibold tracking-[-0.02em] text-[#1c1c1e]">{schema.title}</p>
          {session.test ? (
            <p className="text-[12px] text-[#8e8e93]">
              {session.test.code} · {session.test.price} · {session.test.turnaroundDays} 工作日
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-col gap-1.5">
          {schema.knowledgeQueries?.bookingNotes ? (
            <button
              type="button"
              className="pressable rounded-full bg-[#f2f2f7] px-2.5 py-1 text-[11px] text-[#3a3a3c]"
              onClick={() => onAction(schema.knowledgeQueries!.bookingNotes!)}
            >
              预约须知
            </button>
          ) : null}
          {schema.knowledgeQueries?.instrumentDetails ? (
            <button
              type="button"
              className="pressable rounded-full bg-[#f2f2f7] px-2.5 py-1 text-[11px] text-[#3a3a3c]"
              onClick={() => onAction(schema.knowledgeQueries!.instrumentDetails!)}
            >
              仪器详情
            </button>
          ) : null}
        </div>
      </div>

      <div className="mt-3 rounded-[14px] bg-[#f2f2f7] px-3 py-3">
        <p className="text-[15px] font-semibold">{schema.subtitle || "实验需求"}</p>
        {schema.prompt ? <p className="mt-0.5 text-[13px] text-[#8e8e93]">{schema.prompt}</p> : null}
        {schema.tip ? <p className="mt-2 text-[12px] leading-relaxed text-[#8e8e93]">{schema.tip}</p> : null}
      </div>

      {schema.sections.map((sec) => (
        <div key={sec.id} className="mt-4">
          <p className="text-[13px] font-medium text-[#8e8e93]">{sec.title}</p>
          {sec.fields.map((f) => renderField(f))}
        </div>
      ))}

      <input
        ref={fileRef}
        type="file"
        className="hidden"
        accept="image/*,.pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void onUpload(f);
        }}
      />

      <div className="mt-4 rounded-[14px] border border-black/10 bg-[#f2f2f7] px-3 py-3">
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="text-[12px] text-[#8e8e93]">实时合计（含税）</p>
            <p className="text-[22px] font-semibold tabular-nums tracking-[-0.02em] text-[#ff3b30]">
              {livePricing.total}
            </p>
            <p className="mt-0.5 text-[11px] text-[#8e8e93]">
              小计 {livePricing.subtotal} · 税 {livePricing.tax} · 运费 {livePricing.freight}
              {livePricing.quantity > 1 ? ` · ${livePricing.quantity} 样` : ""}
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-2">
            {quoted && session.test?.code ? (
              <Button
                size="sm"
                variant="secondary"
                className="pressable rounded-full"
                onClick={() => onAction(`加入购物车 ${session.test!.code}`)}
              >
                加入购物车
              </Button>
            ) : null}
            <Button
              size="sm"
              className="pressable rounded-full bg-[#007aff]"
              disabled={quoted || submitting}
              onClick={() => void submit()}
            >
              {quoted ? "已报价" : submitting ? "提交中…" : "提交并报价"}
            </Button>
          </div>
        </div>
        {!quoted && livePricing.lines.filter((l) => l.amountFen > 0).length > 1 ? (
          <ul className="mt-2 max-h-28 space-y-0.5 overflow-y-auto border-t border-black/5 pt-2 text-[11px] text-[#3a3a3c]">
            {livePricing.lines
              .filter((l) => l.role === "base" || l.amountFen > 0)
              .map((l) => (
                <li key={l.key} className="flex justify-between gap-2">
                  <span className="truncate">{l.name}</span>
                  <span className="shrink-0 tabular-nums">{l.amount}</span>
                </li>
              ))}
          </ul>
        ) : null}
        <p className="mt-2 text-[12px] text-[#8e8e93]">
          {quoted
            ? "已生成报价（报价单即测试清单）"
            : saving
              ? "保存中…"
              : session.missing.length
                ? `待填 ${session.missing.length} 项`
                : "必填项已齐，可提交报价"}
        </p>
      </div>
      {error && <p className="mt-2 text-[13px] text-[#ff3b30]">{error}</p>}
    </div>
  );
}
