"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { SectionHeader, SettingsGroup, SettingsRow } from "@/components/ops/SettingsPrimitives";
import type { TestOrderDetail, TestOrderRow } from "@/components/ops/types";
import { opsFetch } from "@/lib/ops-session";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

const STATUS_LABEL: Record<string, string> = {
  draft: "填写中",
  in_progress: "填写中",
  ready: "填写中",
  quoted: "已报价",
  ordered: "已下单",
  confirmed: "已下单",
};

const STATUS_FILTERS = [
  { key: "all", label: "全部" },
  { key: "filling", label: "填写中" },
  { key: "quoted", label: "已报价" },
  { key: "ordered", label: "已下单" },
] as const;

type StatusFilterKey = (typeof STATUS_FILTERS)[number]["key"];

function formatTs(value?: string | null) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("zh-CN", { hour12: false });
}

function MetaRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <span className="shrink-0 text-[13px] text-neutral-500">{label}</span>
      <span className="min-w-0 break-all text-right text-[13px] font-medium text-[#1c1c1e]">
        {value}
      </span>
    </div>
  );
}

export function TestOrdersSection() {
  const [items, setItems] = useState<TestOrderRow[]>([]);
  const [status, setStatus] = useState<StatusFilterKey>("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<TestOrderDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [uploadingResult, setUploadingResult] = useState(false);
  const resultInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback((filter: StatusFilterKey) => {
    setLoading(true);
    const qs = filter === "all" ? "" : `?status=${filter}`;
    fetch(`/api/ops/test-orders${qs}`)
      .then(async (r) => {
        if (!r.ok) throw new Error("load");
        return r.json();
      })
      .then((data: { items: TestOrderRow[] }) => {
        setItems(data.items || []);
        setError(null);
      })
      .catch(() => setError("测试清单加载失败"))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load(status);
  }, [status, load]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      setDetailError(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);
    fetch(`/api/ops/test-orders/${selectedId}`)
      .then(async (r) => {
        if (!r.ok) {
          const body = await r.json().catch(() => ({}));
          throw new Error(body.error || "详情加载失败");
        }
        return r.json();
      })
      .then((data: TestOrderDetail) => {
        if (!cancelled) setDetail(data);
      })
      .catch((e: Error) => {
        if (!cancelled) {
          setDetail(null);
          setDetailError(e.message || "详情加载失败");
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const openDownload = (url: string) => {
    window.open(url, "_blank");
    toast.success("开始下载测试单");
  };

  async function uploadResultZip(file: File) {
    if (!detail) return;
    if (!file.name.toLowerCase().endsWith(".zip")) {
      toast.error("仅支持 .zip 压缩包");
      return;
    }
    setUploadingResult(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await opsFetch(detail.resultZipUploadUrl, { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "上传失败");
        return;
      }
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              resultZip: data.resultZip ?? prev.resultZip,
            }
          : prev,
      );
      toast.success("测试结果已上传");
    } catch {
      toast.error("上传失败");
    } finally {
      setUploadingResult(false);
      if (resultInputRef.current) resultInputRef.current.value = "";
    }
  }

  return (
    <div>
      <SectionHeader
        title="测试清单"
        description="每个检测委托会话即一份测试单。可下载 Markdown 清单（选项答案 + 费用明细 + 合计），并上传测试结果 ZIP 供用户在订单详情下载。点击委托可查看订单详情。"
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => load(status)} disabled={loading}>
          {loading ? "刷新中…" : "刷新"}
        </Button>
        <div
          className="inline-flex flex-wrap items-center gap-1 rounded-[8px] bg-[#f5f5f5] p-1"
          role="tablist"
          aria-label="按状态筛选"
        >
          {STATUS_FILTERS.map((f) => {
            const selected = status === f.key;
            return (
              <button
                key={f.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setStatus(f.key)}
                className={cn(
                  "pressable rounded-[7px] px-2.5 py-1.5 text-[12.5px] transition-colors",
                  selected
                    ? "bg-white font-medium text-[#1c1c1e] shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                    : "text-neutral-600 hover:bg-black/[0.04]",
                )}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </div>

      {error && <p className="mb-3 text-sm text-red-600">{error}</p>}
      {!loading && !items.length && (
        <p className="text-sm text-neutral-400">
          {status === "all"
            ? "暂无委托。在客服对话发送「SEM」填写并提交后会出现在这里。"
            : "该状态下暂无委托。"}
        </p>
      )}

      <SettingsGroup title="最近委托">
        {items.map((row) => (
          <SettingsRow
            key={row.id}
            title={`${row.title} · ${STATUS_LABEL[row.status] || row.status}`}
            description={`${row.testCode || row.schemaId} · ${row.total} · ${row.id.slice(0, 10)}…`}
            onClick={() => setSelectedId(row.id)}
            control={
              <Button
                size="sm"
                className="pressable rounded-full bg-[#007aff]"
                onClick={(e) => {
                  e.stopPropagation();
                  openDownload(row.downloadUrl);
                }}
              >
                下载测试单
              </Button>
            }
          />
        ))}
      </SettingsGroup>

      <Sheet open={Boolean(selectedId)} onOpenChange={(open) => !open && setSelectedId(null)}>
        <SheetContent
          side="right"
          className="w-full gap-0 overflow-y-auto p-0 sm:max-w-md"
          showCloseButton
        >
          <SheetHeader className="border-b border-black/[0.06] px-5 py-4 pr-12">
            <SheetTitle className="text-[17px] font-semibold tracking-[-0.01em] text-[#1c1c1e]">
              订单详情
            </SheetTitle>
            <SheetDescription className="text-[13px] text-neutral-500">
              {detail?.title || (detailLoading ? "加载中…" : "检测委托测试单")}
            </SheetDescription>
          </SheetHeader>

          <div className="space-y-5 px-5 py-4">
            {detailLoading && <p className="text-sm text-neutral-500">正在加载详情…</p>}
            {detailError && <p className="text-sm text-red-600">{detailError}</p>}

            {detail && (
              <>
                <section className="rounded-[8px] bg-[#f5f5f5] px-3.5 divide-y divide-black/[0.06]">
                  <MetaRow label="项目" value={detail.title} />
                  <MetaRow
                    label="状态"
                    value={STATUS_LABEL[detail.status] || detail.status}
                  />
                  <MetaRow label="项目代码" value={detail.testCode || detail.schemaId} />
                  <MetaRow label="会话 ID" value={detail.id} />
                  <MetaRow label="报价 ID" value={detail.quoteId || "—"} />
                  <MetaRow label="订单 ID" value={detail.orderId || "—"} />
                  <MetaRow label="创建" value={formatTs(detail.createdAt)} />
                  <MetaRow label="更新" value={formatTs(detail.updatedAt)} />
                </section>

                <section>
                  <h3 className="mb-2 text-[13px] font-medium text-neutral-500">委托选项</h3>
                  <div className="space-y-3">
                    {detail.answerSections.map((sec) => (
                      <div key={sec.id} className="rounded-[8px] bg-[#f5f5f5] px-3.5 py-2.5">
                        <p className="mb-1.5 text-[12px] font-medium text-neutral-500">
                          {sec.title}
                        </p>
                        <div className="divide-y divide-black/[0.06]">
                          {sec.fields.map((f) => (
                            <MetaRow key={f.id} label={f.label} value={f.display || "—"} />
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                <section>
                  <h3 className="mb-2 text-[13px] font-medium text-neutral-500">费用明细</h3>
                  <div className="overflow-hidden rounded-[8px] bg-[#f5f5f5]">
                    <div className="divide-y divide-black/[0.06]">
                      {detail.pricing.lines.map((line) => (
                        <div
                          key={line.key}
                          className="flex items-start justify-between gap-3 px-3.5 py-2.5"
                        >
                          <div className="min-w-0">
                            <p className="text-[13px] font-medium text-[#1c1c1e]">{line.name}</p>
                            <p className="mt-0.5 text-[12px] text-neutral-500">
                              {line.spec} · ×{line.quantity} · {line.unitPrice}
                            </p>
                          </div>
                          <p className="shrink-0 text-[13px] font-medium text-[#1c1c1e]">
                            {line.amount}
                          </p>
                        </div>
                      ))}
                    </div>
                    <div className="space-y-1 border-t border-black/[0.06] px-3.5 py-3 text-[13px]">
                      <div className="flex justify-between text-neutral-600">
                        <span>小计</span>
                        <span>{detail.subtotal}</span>
                      </div>
                      <div className="flex justify-between text-neutral-600">
                        <span>运费</span>
                        <span>{detail.freight}</span>
                      </div>
                      <div className="flex justify-between text-neutral-600">
                        <span>税额 (13%)</span>
                        <span>{detail.tax}</span>
                      </div>
                      <div className="flex justify-between pt-1 text-[14px] font-semibold text-[#1c1c1e]">
                        <span>合计</span>
                        <span>{detail.total}</span>
                      </div>
                    </div>
                  </div>
                </section>

                <section>
                  <h3 className="mb-2 text-[13px] font-medium text-neutral-500">上传文件</h3>
                  {detail.files.length ? (
                    <ul className="space-y-2 rounded-[8px] bg-[#f5f5f5] px-3.5 py-2.5">
                      {detail.files.map((file) => (
                        <li key={file.id}>
                          <a
                            href={file.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[13px] font-medium text-[#007aff] hover:underline"
                          >
                            {file.name}
                          </a>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="rounded-[8px] bg-[#f5f5f5] px-3.5 py-3 text-[13px] text-neutral-500">
                      无上传文件
                    </p>
                  )}
                </section>

                <section>
                  <h3 className="mb-2 text-[13px] font-medium text-neutral-500">测试结果</h3>
                  <div className="space-y-3 rounded-[8px] bg-[#f5f5f5] px-3.5 py-3">
                    {detail.resultZip ? (
                      <div className="space-y-1">
                        <p className="text-[13px] font-medium text-[#1c1c1e]">
                          {detail.resultZip.name}
                        </p>
                        <p className="text-[12px] text-neutral-500">
                          上传于 {formatTs(detail.resultZip.uploadedAt)}
                        </p>
                        <button
                          type="button"
                          className="text-[13px] font-medium text-[#007aff] hover:underline"
                          onClick={() => {
                            window.open(detail.resultZip!.opsDownloadUrl, "_blank");
                            toast.success("开始下载测试结果");
                          }}
                        >
                          下载测试结果
                        </button>
                      </div>
                    ) : (
                      <p className="text-[13px] text-neutral-500">尚未上传测试结果压缩包</p>
                    )}
                    <input
                      ref={resultInputRef}
                      type="file"
                      accept=".zip,application/zip,application/x-zip-compressed"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void uploadResultZip(f);
                      }}
                    />
                    <Button
                      variant="outline"
                      className="pressable w-full"
                      disabled={uploadingResult}
                      onClick={() => resultInputRef.current?.click()}
                    >
                      {uploadingResult
                        ? "上传中…"
                        : detail.resultZip
                          ? "重新上传测试结果"
                          : "上传测试结果"}
                    </Button>
                  </div>
                </section>

                {detail.summary ? (
                  <section>
                    <h3 className="mb-2 text-[13px] font-medium text-neutral-500">委托摘要</h3>
                    <pre className="overflow-x-auto whitespace-pre-wrap rounded-[8px] bg-[#f5f5f5] px-3.5 py-3 text-[12px] leading-relaxed text-[#1c1c1e]">
                      {detail.summary}
                    </pre>
                  </section>
                ) : null}
              </>
            )}
          </div>

          {detail && (
            <SheetFooter className="border-t border-black/[0.06] bg-white">
              <Button
                className="pressable w-full rounded-full bg-[#007aff]"
                onClick={() => openDownload(detail.downloadUrl)}
              >
                下载测试单
              </Button>
            </SheetFooter>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
