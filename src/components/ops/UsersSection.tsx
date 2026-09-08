"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { SectionHeader, SettingsGroup, SettingsRow } from "@/components/ops/SettingsPrimitives";
import type { OpsUserDetail, OpsUserRow } from "@/components/ops/types";
import { toast } from "sonner";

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

type ProfileDraft = {
  nickname: string;
  orgName: string;
  department: string;
  contactName: string;
  phone: string;
  taxNo: string;
};

const EMPTY_DRAFT: ProfileDraft = {
  nickname: "",
  orgName: "",
  department: "",
  contactName: "",
  phone: "",
  taxNo: "",
};

function draftFromDetail(d: OpsUserDetail): ProfileDraft {
  return {
    nickname: d.nickname,
    orgName: d.orgName,
    department: d.department,
    contactName: d.contactName,
    phone: d.phone,
    taxNo: d.taxNo,
  };
}

export function UsersSection() {
  const [items, setItems] = useState<OpsUserRow[]>([]);
  const [query, setQuery] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<OpsUserDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [draft, setDraft] = useState<ProfileDraft>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createDraft, setCreateDraft] = useState<ProfileDraft>(EMPTY_DRAFT);

  const load = useCallback((q: string) => {
    setLoading(true);
    const qs = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
    fetch(`/api/ops/users${qs}`)
      .then(async (r) => {
        if (!r.ok) throw new Error("load");
        return r.json();
      })
      .then((data: { items: OpsUserRow[] }) => {
        setItems(data.items || []);
        setError(null);
      })
      .catch(() => setError("用户列表加载失败"))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load(query);
  }, [query, load]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      setDetailError(null);
      setDraft(EMPTY_DRAFT);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);
    fetch(`/api/ops/users/${selectedId}`)
      .then(async (r) => {
        if (!r.ok) {
          const body = await r.json().catch(() => ({}));
          throw new Error(body.error || "详情加载失败");
        }
        return r.json();
      })
      .then((data: OpsUserDetail) => {
        if (!cancelled) {
          setDetail(data);
          setDraft(draftFromDetail(data));
        }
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

  function runSearch() {
    setQuery(searchInput.trim());
  }

  async function saveProfile() {
    if (!selectedId) return;
    if (!draft.nickname.trim()) {
      toast.error("昵称不能为空");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/ops/users/${selectedId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "保存失败");
        return;
      }
      const updated = body as OpsUserDetail;
      setDetail(updated);
      setDraft(draftFromDetail(updated));
      toast.success("资料已更新");
      load(query);
    } catch {
      toast.error("网络异常，保存失败");
    } finally {
      setSaving(false);
    }
  }

  async function createUser() {
    if (!createDraft.nickname.trim()) {
      toast.error("昵称不能为空");
      return;
    }
    setCreating(true);
    try {
      const res = await fetch("/api/ops/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(createDraft),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "创建失败");
        return;
      }
      toast.success("用户已创建");
      setCreateOpen(false);
      setCreateDraft(EMPTY_DRAFT);
      load(query);
      if (body.id) setSelectedId(body.id);
    } catch {
      toast.error("网络异常，创建失败");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div>
      <SectionHeader
        title="用户管理"
        description="管理 Prisma 用户资料（非飞书）。可按昵称 / 单位 / 手机搜索；点开行查看地址与近期订单，并编辑基础资料。"
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Input
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") runSearch();
          }}
          placeholder="搜索昵称 / 单位 / 手机"
          className="h-9 max-w-xs rounded-[8px] border-0 bg-[#f5f5f5] text-[13px] shadow-none focus-visible:ring-1 focus-visible:ring-black/10"
        />
        <Button variant="secondary" onClick={runSearch} disabled={loading}>
          搜索
        </Button>
        <Button variant="secondary" onClick={() => load(query)} disabled={loading}>
          {loading ? "刷新中…" : "刷新"}
        </Button>
        <Button
          className="pressable rounded-full bg-[#007aff]"
          onClick={() => {
            setCreateDraft(EMPTY_DRAFT);
            setCreateOpen(true);
          }}
        >
          新建用户
        </Button>
      </div>

      {error && <p className="mb-3 text-sm text-red-600">{error}</p>}
      {loading && <p className="mb-3 text-sm text-neutral-500">正在加载用户…</p>}
      {!loading && !items.length && (
        <p className="text-sm text-neutral-400">
          {query ? "无匹配用户，试试其他关键词。" : "暂无用户。可通过「新建用户」或种子数据写入演示账号。"}
        </p>
      )}

      <SettingsGroup title={`用户（${items.length}）`}>
        {items.map((row) => (
          <SettingsRow
            key={row.id}
            title={`${row.nickname} · ${row.orgName || "未填单位"}`}
            description={`${row.department || "—"} · ${row.phone || "无手机"} · ${row.orderCount} 单 · ${formatTs(row.createdAt)}`}
            onClick={() => setSelectedId(row.id)}
            control={
              <span className="text-[12.5px] text-neutral-400">{row.id}</span>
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
              用户详情
            </SheetTitle>
            <SheetDescription className="text-[13px] text-neutral-500">
              {detail?.nickname || (detailLoading ? "加载中…" : "资料与订单")}
            </SheetDescription>
          </SheetHeader>

          <div className="space-y-5 px-5 py-4">
            {detailLoading && <p className="text-sm text-neutral-500">正在加载详情…</p>}
            {detailError && <p className="text-sm text-red-600">{detailError}</p>}

            {detail && (
              <>
                <section className="rounded-[8px] bg-[#f5f5f5] px-3.5 divide-y divide-black/[0.06]">
                  <MetaRow label="用户 ID" value={detail.id} />
                  <MetaRow label="订单数" value={detail.orderCount} />
                  <MetaRow label="地址数" value={detail.addressCount} />
                  <MetaRow label="创建" value={formatTs(detail.createdAt)} />
                </section>

                <section>
                  <h3 className="mb-2 text-[13px] font-medium text-neutral-500">基础资料</h3>
                  <div className="space-y-2.5 rounded-[8px] bg-[#f5f5f5] px-3.5 py-3">
                    {(
                      [
                        ["nickname", "昵称"],
                        ["orgName", "单位"],
                        ["department", "部门/课题组"],
                        ["contactName", "联系人"],
                        ["phone", "手机"],
                        ["taxNo", "税号"],
                      ] as const
                    ).map(([key, label]) => (
                      <label key={key} className="block">
                        <span className="mb-1 block text-[12px] text-neutral-500">{label}</span>
                        <Input
                          value={draft[key]}
                          onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
                          className="h-9 rounded-[7px] border-0 bg-white text-[13px] shadow-none focus-visible:ring-1 focus-visible:ring-black/10"
                        />
                      </label>
                    ))}
                  </div>
                </section>

                <section>
                  <h3 className="mb-2 text-[13px] font-medium text-neutral-500">收货地址</h3>
                  {detail.addresses.length ? (
                    <div className="space-y-2">
                      {detail.addresses.map((a) => (
                        <div key={a.id} className="rounded-[8px] bg-[#f5f5f5] px-3.5 py-2.5">
                          <p className="text-[13px] font-medium text-[#1c1c1e]">
                            {a.label}
                            {a.isDefault ? " · 默认" : ""}
                            {a.coldChain ? " · 冷链" : ""}
                          </p>
                          <p className="mt-0.5 text-[12.5px] text-neutral-500">
                            {a.receiver} · {a.phone}
                          </p>
                          <p className="mt-0.5 text-[12.5px] text-neutral-600">{a.fullAddress}</p>
                          {a.hazardNote ? (
                            <p className="mt-1 text-[12px] text-neutral-500">{a.hazardNote}</p>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="rounded-[8px] bg-[#f5f5f5] px-3.5 py-3 text-[13px] text-neutral-500">
                      暂无地址
                    </p>
                  )}
                </section>

                <section>
                  <h3 className="mb-2 text-[13px] font-medium text-neutral-500">近期订单</h3>
                  {detail.recentOrders.length ? (
                    <div className="overflow-hidden rounded-[8px] bg-[#f5f5f5] divide-y divide-black/[0.06]">
                      {detail.recentOrders.map((o) => (
                        <div key={o.id} className="px-3.5 py-2.5">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-[13px] font-medium text-[#1c1c1e]">
                                {o.statusLabel} · {o.total}
                              </p>
                              <p className="mt-0.5 text-[12px] text-neutral-500">
                                {o.items.map((i) => i.name).join("、") || o.kind} ·{" "}
                                {formatTs(o.createdAt)}
                              </p>
                            </div>
                            <span className="shrink-0 text-[11px] text-neutral-400">
                              {o.id.slice(0, 10)}…
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="rounded-[8px] bg-[#f5f5f5] px-3.5 py-3 text-[13px] text-neutral-500">
                      暂无订单
                    </p>
                  )}
                </section>
              </>
            )}
          </div>

          {detail && (
            <SheetFooter className="border-t border-black/[0.06] bg-white">
              <Button
                className="pressable w-full rounded-full bg-[#007aff]"
                disabled={saving}
                onClick={saveProfile}
              >
                {saving ? "保存中…" : "保存资料"}
              </Button>
            </SheetFooter>
          )}
        </SheetContent>
      </Sheet>

      <Sheet open={createOpen} onOpenChange={setCreateOpen}>
        <SheetContent
          side="right"
          className="w-full gap-0 overflow-y-auto p-0 sm:max-w-md"
          showCloseButton
        >
          <SheetHeader className="border-b border-black/[0.06] px-5 py-4 pr-12">
            <SheetTitle className="text-[17px] font-semibold tracking-[-0.01em] text-[#1c1c1e]">
              新建用户
            </SheetTitle>
            <SheetDescription className="text-[13px] text-neutral-500">
              写入 Prisma User；ID 可自动生成。
            </SheetDescription>
          </SheetHeader>
          <div className="space-y-2.5 px-5 py-4">
            {(
              [
                ["nickname", "昵称 *"],
                ["orgName", "单位"],
                ["department", "部门/课题组"],
                ["contactName", "联系人"],
                ["phone", "手机"],
                ["taxNo", "税号"],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="block">
                <span className="mb-1 block text-[12px] text-neutral-500">{label}</span>
                <Input
                  value={createDraft[key]}
                  onChange={(e) => setCreateDraft((d) => ({ ...d, [key]: e.target.value }))}
                  className="h-9 rounded-[7px] border-0 bg-[#f5f5f5] text-[13px] shadow-none focus-visible:ring-1 focus-visible:ring-black/10"
                />
              </label>
            ))}
          </div>
          <SheetFooter className="border-t border-black/[0.06] bg-white">
            <Button
              className="pressable w-full rounded-full bg-[#007aff]"
              disabled={creating}
              onClick={createUser}
            >
              {creating ? "创建中…" : "创建"}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}
