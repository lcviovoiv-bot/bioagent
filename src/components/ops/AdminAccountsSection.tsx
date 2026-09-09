"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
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
import {
  OPS_PERMISSION_LABELS,
  SUB_ADMIN_PERMISSION_KEYS,
  type OpsPermissionKey,
  type PublicAdmin,
} from "@/lib/ops-permissions";
import { opsFetch } from "@/lib/ops-session";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

function formatTs(value?: string | null) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("zh-CN", { hour12: false });
}

function PermissionCheckboxes({
  value,
  onChange,
  disabled,
}: {
  value: OpsPermissionKey[];
  onChange: (next: OpsPermissionKey[]) => void;
  disabled?: boolean;
}) {
  const set = useMemo(() => new Set(value), [value]);
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {SUB_ADMIN_PERMISSION_KEYS.map((key) => {
        const checked = set.has(key);
        return (
          <label
            key={key}
            className={cn(
              "flex items-center gap-2 rounded-[7px] bg-white/70 px-3 py-2 text-[13px]",
              disabled ? "opacity-60" : "cursor-pointer hover:bg-white",
            )}
          >
            <input
              type="checkbox"
              className="h-3.5 w-3.5 accent-neutral-800"
              checked={checked}
              disabled={disabled}
              onChange={() => {
                const next = new Set(set);
                if (checked) next.delete(key);
                else next.add(key);
                onChange([...next]);
              }}
            />
            <span>{OPS_PERMISSION_LABELS[key]}</span>
          </label>
        );
      })}
    </div>
  );
}

export function AdminAccountsSection({ currentAdminId }: { currentAdminId?: string }) {
  const [items, setItems] = useState<PublicAdmin[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [selected, setSelected] = useState<PublicAdmin | null>(null);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [createPerms, setCreatePerms] = useState<OpsPermissionKey[]>(["orders", "overview"]);
  const [editPerms, setEditPerms] = useState<OpsPermissionKey[]>([]);
  const [editActive, setEditActive] = useState(true);
  const [editPassword, setEditPassword] = useState("");

  const load = useCallback(() => {
    setLoading(true);
    opsFetch("/api/ops/admins")
      .then(async (r) => {
        if (!r.ok) {
          const body = await r.json().catch(() => ({}));
          throw new Error(body.error || "加载失败");
        }
        return r.json();
      })
      .then((data: { items: PublicAdmin[] }) => {
        setItems(data.items || []);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "管理员列表加载失败"))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function openCreate() {
    setUsername("");
    setPassword("");
    setCreatePerms(["orders", "overview"]);
    setCreateOpen(true);
  }

  function openEdit(admin: PublicAdmin) {
    setSelected(admin);
    setEditPerms(admin.role === "super" ? [...SUB_ADMIN_PERMISSION_KEYS] : [...admin.permissions]);
    setEditActive(admin.active);
    setEditPassword("");
    setEditOpen(true);
  }

  async function createAdmin() {
    if (!username.trim()) {
      toast.error("请填写用户名");
      return;
    }
    if (password.length < 6) {
      toast.error("密码至少 6 位");
      return;
    }
    setCreating(true);
    try {
      const res = await opsFetch("/api/ops/admins", {
        method: "POST",
        body: JSON.stringify({
          username: username.trim(),
          password,
          permissions: createPerms,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "创建失败");
        return;
      }
      toast.success("已添加子管理员");
      setCreateOpen(false);
      load();
    } catch {
      toast.error("网络异常，创建失败");
    } finally {
      setCreating(false);
    }
  }

  async function saveEdit() {
    if (!selected) return;
    setSaving(true);
    try {
      const body: Record<string, unknown> = { active: editActive };
      if (selected.role !== "super") {
        body.permissions = editPerms;
      }
      if (editPassword.trim()) {
        body.password = editPassword.trim();
      }
      const res = await opsFetch(`/api/ops/admins/${selected.id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "保存失败");
        return;
      }
      toast.success("已更新");
      setEditOpen(false);
      load();
    } catch {
      toast.error("网络异常，保存失败");
    } finally {
      setSaving(false);
    }
  }

  async function deleteAdmin(admin: PublicAdmin) {
    if (admin.id === currentAdminId) {
      toast.error("不能删除当前登录账号");
      return;
    }
    if (!window.confirm(`确认删除管理员「${admin.username}」？此操作不可恢复。`)) return;
    try {
      const res = await opsFetch(`/api/ops/admins/${admin.id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "删除失败");
        return;
      }
      toast.success("已删除");
      if (selected?.id === admin.id) setEditOpen(false);
      load();
    } catch {
      toast.error("网络异常，删除失败");
    }
  }

  return (
    <div className="space-y-8">
      <SectionHeader
        title="管理员账号"
        description="管理履约台登录账号。超级管理员可添加/删除子管理员并分配板块权限；与 C 端「用户管理」相互独立。"
      />

      <SettingsGroup title="操作">
        <SettingsRow
          title="添加子管理员"
          description="设置用户名、初始密码与可见板块"
          control={
            <Button type="button" size="sm" onClick={openCreate}>
              添加
            </Button>
          }
        />
      </SettingsGroup>

      <SettingsGroup title="账号列表">
        {loading ? (
          <div className="px-4 py-8 text-center text-[13px] text-neutral-500">加载中…</div>
        ) : error ? (
          <div className="space-y-3 px-4 py-6 text-center">
            <p className="text-[13px] text-red-600">{error}</p>
            <Button type="button" variant="outline" size="sm" onClick={load}>
              重试
            </Button>
          </div>
        ) : items.length === 0 ? (
          <div className="px-4 py-8 text-center text-[13px] text-neutral-500">暂无管理员账号</div>
        ) : (
          items.map((admin) => {
            const roleLabel = admin.role === "super" ? "超级管理员" : "子管理员";
            const permText =
              admin.role === "super"
                ? "全部权限"
                : admin.permissions.length
                  ? admin.permissions.map((k) => OPS_PERMISSION_LABELS[k]).join("、")
                  : "无板块权限";
            return (
              <SettingsRow
                key={admin.id}
                title={admin.username}
                description={`${roleLabel} · ${admin.active ? "启用" : "已停用"} · ${permText}`}
                onClick={() => openEdit(admin)}
                control={
                  <div className="flex items-center gap-2">
                    <span className="text-[12px] text-neutral-400">{formatTs(admin.createdAt)}</span>
                    {admin.role !== "super" ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-red-600 hover:text-red-700"
                        onClick={(e) => {
                          e.stopPropagation();
                          void deleteAdmin(admin);
                        }}
                      >
                        删除
                      </Button>
                    ) : null}
                  </div>
                }
              />
            );
          })
        )}
      </SettingsGroup>

      <Sheet open={createOpen} onOpenChange={setCreateOpen}>
        <SheetContent className="w-full sm:max-w-md overflow-y-auto">
          <SheetHeader>
            <SheetTitle>添加子管理员</SheetTitle>
            <SheetDescription>创建后可立即登录履约台；请妥善保管初始密码。</SheetDescription>
          </SheetHeader>
          <div className="mt-6 space-y-4 px-1">
            <label className="block space-y-1.5">
              <span className="text-[13px] text-neutral-500">用户名</span>
              <Input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="如 ops_zhang" />
            </label>
            <label className="block space-y-1.5">
              <span className="text-[13px] text-neutral-500">初始密码</span>
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="至少 6 位"
              />
            </label>
            <div className="space-y-2">
              <p className="text-[13px] text-neutral-500">板块权限</p>
              <PermissionCheckboxes value={createPerms} onChange={setCreatePerms} />
              <p className="text-[12px] text-neutral-400">「管理员账号」仅超级管理员可见，不可分配给子管理员。</p>
            </div>
          </div>
          <SheetFooter className="mt-6">
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
              取消
            </Button>
            <Button type="button" disabled={creating} onClick={() => void createAdmin()}>
              {creating ? "创建中…" : "创建"}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Sheet open={editOpen} onOpenChange={setEditOpen}>
        <SheetContent className="w-full sm:max-w-md overflow-y-auto">
          <SheetHeader>
            <SheetTitle>{selected?.username || "编辑管理员"}</SheetTitle>
            <SheetDescription>
              {selected?.role === "super" ? "超级管理员拥有全部权限" : "调整权限、停用或重置密码"}
            </SheetDescription>
          </SheetHeader>
          {selected ? (
            <div className="mt-6 space-y-4 px-1">
              <div className="rounded-[8px] bg-[#f5f5f5] px-4 py-3 text-[13px] text-neutral-600">
                <p>角色：{selected.role === "super" ? "超级管理员" : "子管理员"}</p>
                <p className="mt-1">创建于 {formatTs(selected.createdAt)}</p>
              </div>

              {selected.role !== "super" ? (
                <div className="space-y-2">
                  <p className="text-[13px] text-neutral-500">板块权限</p>
                  <PermissionCheckboxes value={editPerms} onChange={setEditPerms} />
                </div>
              ) : null}

              <label className="flex items-center gap-2 text-[13px]">
                <input
                  type="checkbox"
                  className="h-3.5 w-3.5 accent-neutral-800"
                  checked={editActive}
                  onChange={(e) => setEditActive(e.target.checked)}
                  disabled={selected.role === "super"}
                />
                账号启用
              </label>

              <label className="block space-y-1.5">
                <span className="text-[13px] text-neutral-500">重置密码（可选）</span>
                <Input
                  type="password"
                  value={editPassword}
                  onChange={(e) => setEditPassword(e.target.value)}
                  placeholder="留空则不修改"
                />
              </label>
            </div>
          ) : null}
          <SheetFooter className="mt-6 flex-wrap gap-2">
            {selected && selected.role !== "super" ? (
              <Button
                type="button"
                variant="ghost"
                className="mr-auto text-red-600"
                onClick={() => void deleteAdmin(selected)}
              >
                删除
              </Button>
            ) : null}
            <Button type="button" variant="outline" onClick={() => setEditOpen(false)}>
              取消
            </Button>
            <Button type="button" disabled={saving || !selected} onClick={() => void saveEdit()}>
              {saving ? "保存中…" : "保存"}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}
