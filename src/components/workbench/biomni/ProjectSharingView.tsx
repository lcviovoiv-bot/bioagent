"use client";

/**
 * 项目分享面（对齐上游 `Share project`：Members + Workspace 两段）。
 *
 * 上游把这两段做成一个弹窗，数据来自 `projects/{id}/members` 与
 * `projects/{id}/workspace-access`；两段都有同一条前置 predicate：
 * 工作区没开 `enable_team_sharing`（或不是 team/enterprise）时接口 403
 * `Project sharing is not enabled for this workspace`，面板整块不渲染。
 *
 * 工作台弹层与可深链的设置页（`/projects/[id]/settings`）复用同一权限状态与保存操作。
 * 三档取值跟上游一致：
 * `""` = Only people invited，`viewer` = Everyone Viewer，`editor` = Everyone Editor。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Combobox } from "@base-ui/react/combobox";
import Link from "next/link";
import { ArrowLeft, Loader2, Trash2, UserPlus } from "lucide-react";
import { authHeaders } from "@/lib/client-auth";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { inputCls, labelSmCls, outlineBtnCls, primaryBtnCls } from "./settings-ui";

type Member = { userId: string; role: string; name: string; addedAt?: string };
type Candidate = { userId: string; name: string };
type WorkspaceState = {
  role: string;
  canShareWithWorkspace: boolean;
  onlyAdminsCanShareProjectsWithWorkspace: boolean;
  isOwner: boolean;
  canManageAccess: boolean;
};

const ACCESS_OPTIONS = [
  { value: "", labelEn: "Only people invited", labelZh: "仅受邀的人", descEn: "Members listed below can open this project.", descZh: "只有下面列出的成员可以打开这个项目。" },
  { value: "viewer", labelEn: "Everyone Viewer", labelZh: "工作区成员（只读）", descEn: "Anyone in your workspace can view, nobody else.", descZh: "工作区里的人都能查看，其他人不行。" },
  { value: "editor", labelEn: "Everyone Editor", labelZh: "工作区成员（可编辑）", descEn: "Anyone in your workspace can view and edit.", descZh: "工作区里的人都能查看并编辑。" },
] as const;

export function ProjectSharingView({ projectId, compact = false }: { projectId: string; compact?: boolean }) {
  const { locale } = useI18n();
  const en = locale === "en";

  const [projectName, setProjectName] = useState("");
  const [role, setRole] = useState("");
  const [members, setMembers] = useState<Member[]>([]);
  const [owner, setOwner] = useState<Candidate | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [workspace, setWorkspace] = useState<WorkspaceState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [disabled, setDisabled] = useState(false);
  const [pickUserId, setPickUserId] = useState("");
  const [pickRole, setPickRole] = useState("viewer");
  const [search, setSearch] = useState("");
  const canManageMembers = role === "owner" || role === "admin";
  const canManageMember = (member: Member) => canManageMembers && (role === "owner" || member.role !== "admin");

  const version = useRef(0);
  const load = useCallback(() => {
    const current = ++version.current;
    const headers = authHeaders();
    return Promise.all([
        fetch(`/api/projects/${encodeURIComponent(projectId)}`, { headers, cache: "no-store" }),
        fetch(`/api/projects/${encodeURIComponent(projectId)}/members`, { headers, cache: "no-store" }),
        fetch(`/api/projects/${encodeURIComponent(projectId)}/workspace-access`, { headers, cache: "no-store" }),
      ]).then(async ([projectRes, membersRes, accessRes]) => {
      if (version.current !== current) return;
      if (projectRes.status === 404) {
        setError(en ? "Project not found, or you have no access to it." : "项目不存在，或你没有访问权限。");
        return;
      }
      if (!projectRes.ok) throw new Error(String(projectRes.status));
      const project = (await projectRes.json().catch(() => null)) as { project?: { name?: string }; role?: string } | null;
      setProjectName(project?.project?.name ?? "");
      setRole(project?.role ?? "");

      // 分享面被工作区挡掉时，上游是「整块不渲染」而不是报错。
      if (membersRes.status === 403 || accessRes.status === 403) {
        setDisabled(true);
        return;
      }
      if (!membersRes.ok || !accessRes.ok) throw new Error(String(membersRes.status || accessRes.status));
      const listing = (await membersRes.json()) as { members?: Member[]; candidates?: Candidate[]; owner?: Candidate };
      const access = (await accessRes.json()) as WorkspaceState;
      if (version.current !== current) return;
      setError("");
      setMembers(listing.members ?? []);
      setDisabled(false);
      setOwner(listing.owner ?? null);
      setCandidates(listing.candidates ?? []);
      setWorkspace(access);
    }).catch(() => {
      if (version.current === current) setError(en ? "Unable to load sharing settings." : "分享设置加载失败，请稍后重试。");
    }).finally(() => {
      if (version.current === current) setLoading(false);
    });
  }, [en, projectId]);

  useEffect(() => {
    void load();
    window.addEventListener("focus", load);
    return () => { version.current++; window.removeEventListener("focus", load); };
  }, [load]);

  async function mutate(key: string, run: () => Promise<Response>, doneEn: string, doneZh: string) {
    setBusy(key);
    setNotice("");
    setError("");
    try {
      const response = await run();
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        setNotice(describeError(body?.error ?? "", en));
        return;
      }
      setNotice(en ? doneEn : doneZh);
      await load();
      return true;
    } catch {
      setNotice(en ? "Network error, please retry." : "网络异常，请重试。");
    } finally {
      setBusy("");
    }
  }

  const setAccess = (next: string) =>
    mutate(
      `access-${next}`,
      () =>
        next
          ? fetch(`/api/projects/${encodeURIComponent(projectId)}/workspace-access`, {
              method: "PUT",
              headers: { "Content-Type": "application/json", ...authHeaders() },
              body: JSON.stringify({ role: next }),
            })
          : fetch(`/api/projects/${encodeURIComponent(projectId)}/workspace-access`, {
              method: "DELETE",
              headers: authHeaders(),
            }),
      "Workspace access updated.",
      "工作区可见性已更新。",
    );

  const addMember = () => {
    if (!pickUserId) return;
    return mutate(
      "add",
      () =>
        fetch(`/api/projects/${encodeURIComponent(projectId)}/members`, {
          method: "PUT",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ userId: pickUserId, role: pickRole }),
        }),
      "Invitation added.",
      "已添加成员。",
    ).then(saved => { if (saved) { setPickUserId(""); setSearch(""); } });
  };

  const changeRole = (userId: string, nextRole: string) =>
    mutate(
      `role-${userId}`,
      () =>
        fetch(`/api/projects/${encodeURIComponent(projectId)}/members`, {
          method: "PUT",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ userId, role: nextRole }),
        }),
      "Role updated.",
      "角色已更新。",
    );

  const removeMember = (userId: string) =>
    mutate(
      `remove-${userId}`,
      () =>
        fetch(`/api/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(userId)}`, {
          method: "DELETE",
          headers: authHeaders(),
        }),
      "Member removed.",
      "已移除成员。",
    );

  const roleOptions = <>
    <option value="viewer">Viewer</option>
    <option value="editor">Editor</option>
    {role === "owner" && <option value="admin">Admin</option>}
  </>;
  if (compact) {
    if (loading) return <div role="status" className="flex justify-center py-8"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>;
    if (error || disabled) return <p role="alert" className="text-sm text-muted-foreground">{error ||
      (en ? "Project sharing is not enabled for this workspace." : "当前工作区未启用项目分享。")}</p>;
    const selected = candidates.find(person => person.userId === pickUserId) ?? null;
    const personName = (p: Candidate) => p.name || p.userId;
    const selectClass = "h-8 rounded-md border border-input bg-background px-2 text-xs";
    return <div className="space-y-5">
      <div className="space-y-1">
        <p className="truncate text-sm font-medium" title={projectName}>{projectName}</p>
        <p className="text-xs text-muted-foreground">{en ? "Manage access to this project." : "管理此项目的访问权限。"}</p>
      </div>
      {canManageMembers && <section className="space-y-2" aria-label="Add project member">
        <div className="space-y-1 text-xs text-muted-foreground">
          <p><span className="font-medium text-foreground">Viewer: </span>{en ? "Read-only access to the project." : "可只读访问项目。"}</p>
          <p><span className="font-medium text-foreground">Editor: </span>{en ? "Can edit supported project content." : "可编辑已支持协作的项目内容。"}</p>
          <p><span className="font-medium text-foreground">Admin: </span>{en ? "Can manage members, project settings, and deletion." : "可管理成员、项目设置及删除项目。"}</p>
        </div>
        <div className="flex items-center gap-2 pt-1">
          <Combobox.Root items={candidates} value={selected} inputValue={search} onInputValueChange={setSearch}
            itemToStringLabel={personName} itemToStringValue={person => person.userId}
            onValueChange={person => { setPickUserId(person?.userId ?? ""); setSearch(person ? personName(person) : ""); }}>
            <Combobox.Input aria-label="Workspace member" placeholder={en ? "Search workspace members" : "搜索工作区成员"}
              disabled={Boolean(busy)} className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm" />
            <Combobox.Portal>
              <Combobox.Positioner sideOffset={4} className="z-[60]">
                <Combobox.Popup className="max-h-48 w-[var(--anchor-width)] overflow-y-auto rounded-md border bg-popover p-1 shadow-md">
                  <Combobox.Empty className="p-2 text-xs text-muted-foreground">{en ? "No members found" : "没有找到成员"}</Combobox.Empty>
                  <Combobox.List aria-label="Workspace members">
                    {(person: Candidate) => <Combobox.Item key={person.userId} value={person}
                      className="cursor-pointer rounded px-2 py-1 text-sm data-highlighted:bg-accent">{personName(person)}</Combobox.Item>}
                  </Combobox.List>
                </Combobox.Popup>
              </Combobox.Positioner>
            </Combobox.Portal>
          </Combobox.Root>
          <select aria-label="Project role" value={pickRole} onChange={e => setPickRole(e.target.value)} disabled={Boolean(busy)} className={selectClass}>{roleOptions}</select>
          <button type="button" disabled={!selected || search !== personName(selected) || Boolean(busy)}
            onClick={() => void addMember()} className="h-8 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-50">{en ? "Add" : "添加"}</button>
        </div>
      </section>}
      <section aria-label="People with project access" className="space-y-2">
        <h3 className="text-sm font-medium">People with access</h3>
        <ul className="max-h-64 space-y-1 overflow-y-auto rounded-md border p-1">
          {owner && <li className="flex items-center gap-2 rounded px-2 py-1.5 text-xs"><span className="min-w-0 flex-1 truncate">{personName(owner)}</span><span className="text-muted-foreground">Owner</span></li>}
          {members.map(member => <li key={member.userId} className="flex items-center gap-2 rounded px-2 py-1.5 text-xs hover:bg-muted/50">
            <span className="min-w-0 flex-1 truncate">{personName(member)}</span>
            {canManageMember(member) ? <>
              <select aria-label={"Role for " + personName(member)} value={member.role} disabled={Boolean(busy)}
                onChange={e => void changeRole(member.userId, e.target.value)} className={selectClass}>{roleOptions}</select>
              <button type="button" aria-label={"Remove " + personName(member)} disabled={Boolean(busy)} onClick={() => void removeMember(member.userId)}
                className="inline-flex size-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-destructive"><Trash2 className="size-3.5" /></button>
            </> : <span className="capitalize text-muted-foreground">{member.role}</span>}
          </li>)}
        </ul>
      </section>
      {workspace && <section className="space-y-2">
        <h3 className="text-sm font-medium">Team access</h3>
        <select aria-label="Team access" value={workspace.role} className={selectClass + " w-full"} disabled={!workspace.canManageAccess || Boolean(busy)}
          onChange={e => void setAccess(e.target.value)}>{ACCESS_OPTIONS.map(option => <option key={option.value} value={option.value}
            disabled={Boolean(option.value) && !workspace.canShareWithWorkspace}>{option.labelEn}</option>)}</select>
        {workspace.canManageAccess && !workspace.canShareWithWorkspace && workspace.onlyAdminsCanShareProjectsWithWorkspace &&
          <p className="text-xs text-muted-foreground">{en ? "Only workspace admins can share projects with everyone in the workspace." : "只有工作区管理员可以向整个工作区分享项目。"}</p>}
      </section>}
      {notice && <p role="status" className="text-xs text-muted-foreground">{notice}</p>}
    </div>;
  }
  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex h-20 shrink-0 items-center gap-3 border-b border-border px-5 text-sm font-medium">
        <Link href={`/projects/${encodeURIComponent(projectId)}/tasks`} className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" />
          {en ? "Tasks" : "任务"}
        </Link>
        <span className="text-muted-foreground">/</span>
        <span>{en ? "Share project" : "分享项目"}</span>
        {projectName ? <span className="truncate text-muted-foreground">{projectName}</span> : null}
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[820px] px-5 py-8">
          {loading ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground" aria-busy="true">
              <Loader2 className="h-4 w-4 animate-spin" />
              {en ? "Loading…" : "加载中…"}
            </p>
          ) : error ? (
            <p className="text-sm text-destructive">{error}</p>
          ) : disabled ? (
            <div className="rounded-lg border border-border bg-muted/30 p-6 text-sm text-muted-foreground">
              {en
                ? "Project sharing is not enabled for this workspace."
                : "当前工作区未启用项目分享。"}
            </div>
          ) : (
            <div className="space-y-10">
              <section className="space-y-4">
                <div>
                  <h2 className="text-base font-semibold">{en ? "People with access" : "有访问权限的人"}</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {en
                      ? "The owner and project admins manage members. Only the owner can assign or change admins."
                      : "项目归属人和管理员可管理成员。只有归属人可以授予或撤销管理员权限。"}
                  </p>
                </div>

                <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                  {members.length === 0 ? (
                    <li className="px-4 py-4 text-sm text-muted-foreground">
                      {en ? "No individually invited members yet." : "尚未单独邀请成员。"}
                    </li>
                  ) : (
                    members.map((member) => (
                      <li key={member.userId} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                        <span className="min-w-0 flex-1 truncate">{member.name || member.userId}</span>
                        {canManageMember(member) ? (
                          <>
                            <select
                              aria-label={en ? "Member role" : "成员角色"}
                              value={member.role}
                              disabled={busy === `role-${member.userId}`}
                              onChange={(event) => void changeRole(member.userId, event.target.value)}
                              className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                            >
                              <option value="viewer">{en ? "Viewer" : "只读"}</option>
                              <option value="editor">{en ? "Editor" : "可编辑"}</option>
                              {role === "owner" && <option value="admin">Admin</option>}
                            </select>
                            <button
                              type="button"
                              aria-label={en ? "Remove member" : "移除成员"}
                              disabled={busy === `remove-${member.userId}`}
                              onClick={() => void removeMember(member.userId)}
                              className={cn(outlineBtnCls, "h-9 px-2")}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </>
                        ) : (
                          <span className="capitalize text-muted-foreground">{member.role === "admin" ? "Admin" : member.role === "editor" ? (en ? "Editor" : "可编辑") : en ? "Viewer" : "只读"}</span>
                        )}
                      </li>
                    ))
                  )}
                </ul>

                {canManageMembers ? (
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-[220px] flex-1 space-y-1.5">
                      <label className={labelSmCls} htmlFor="project-member-pick">
                        {en ? "Invite from workspace" : "从工作区邀请"}
                      </label>
                      <select
                        id="project-member-pick"
                        value={pickUserId}
                        onChange={(event) => setPickUserId(event.target.value)}
                        className={cn(inputCls, "h-10")}
                      >
                        <option value="">{en ? "Select a workspace member" : "选择工作区成员"}</option>
                        {candidates.map((candidate) => (
                          <option key={candidate.userId} value={candidate.userId}>
                            {candidate.name || candidate.userId}
                          </option>
                        ))}
                      </select>
                    </div>
                    <select
                      aria-label={en ? "New member role" : "新成员角色"}
                      value={pickRole}
                      onChange={(event) => setPickRole(event.target.value)}
                      className="h-10 rounded-md border border-input bg-background px-2 text-sm"
                    >
                      <option value="viewer">{en ? "Viewer" : "只读"}</option>
                      <option value="editor">{en ? "Editor" : "可编辑"}</option>
                      {role === "owner" && <option value="admin">Admin</option>}
                    </select>
                    <button
                      type="button"
                      disabled={!pickUserId || busy === "add"}
                      onClick={() => void addMember()}
                      className={cn(primaryBtnCls, "h-10 disabled:opacity-50")}
                    >
                      <UserPlus className="h-4 w-4" />
                      {en ? "Add" : "添加"}
                    </button>
                  </div>
                ) : null}
                {canManageMembers && candidates.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {en
                      ? "No workspace members left to invite. Add people to your workspace first."
                      : "没有可邀请的工作区成员了，先把人加进工作区。"}
                  </p>
                ) : null}
              </section>

              <section className="space-y-4">
                <div>
                  <h2 className="text-base font-semibold">{en ? "Workspace access" : "工作区可见性"}</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {en
                      ? "Decide whether everyone in your workspace can open this project, or only the people listed above."
                      : "决定工作区里的人能否打开这个项目，还是只有上面列出的成员可以。"}
                  </p>
                </div>

                <div className="space-y-2">
                  {ACCESS_OPTIONS.map((option) => {
                    const active = (workspace?.role ?? "") === option.value;
                    const restricted = Boolean(option.value) && workspace && !workspace.canShareWithWorkspace;
                    return (
                      <button
                        key={option.value || "private"}
                        type="button"
                        disabled={!workspace?.canManageAccess || restricted || Boolean(busy)}
                        onClick={() => void setAccess(option.value)}
                        className={cn(
                          "flex w-full items-start gap-3 rounded-lg border p-4 text-left transition-colors",
                          active ? "border-primary bg-primary/5" : "border-border hover:bg-muted/30",
                          (!workspace?.canManageAccess || restricted) && "cursor-not-allowed opacity-60",
                        )}
                      >
                        <span className={cn("mt-1 h-4 w-4 shrink-0 rounded-full border", active ? "border-primary bg-primary" : "border-input")} />
                        <span className="min-w-0">
                          <span className="block text-sm font-medium">{en ? option.labelEn : option.labelZh}</span>
                          <span className="mt-0.5 block text-xs text-muted-foreground">{en ? option.descEn : option.descZh}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>

                {workspace && !workspace.canShareWithWorkspace && workspace.onlyAdminsCanShareProjectsWithWorkspace ? (
                  <p className="text-xs text-muted-foreground">
                    {en
                      ? "Only workspace admins can share projects with the whole workspace."
                      : "只有工作区管理员可以把项目分享给整个工作区。"}
                  </p>
                ) : null}
                {workspace && !workspace.canManageAccess ? (
                  <p className="text-xs text-muted-foreground">
                    {en ? "The project owner and admins manage workspace access." : "项目归属人和管理员可更改工作区可见性。"}
                  </p>
                ) : null}
              </section>

              {notice ? <p className="text-sm text-muted-foreground">{notice}</p> : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** 上游只给一句通用文案，这里按错误码补一句人话，未知码原样透出。 */
function describeError(code: string, en: boolean): string {
  switch (code) {
    case "sharing_disabled_for_workspace":
      return en ? "Project sharing is not enabled for this workspace." : "当前工作区未启用项目分享。";
    case "workspace_sharing_restricted_to_admins":
      return en ? "Only workspace admins can share projects with the whole workspace." : "只有工作区管理员可以把项目分享给整个工作区。";
    case "user_not_in_workspace":
      return en ? "That person is not in your workspace." : "这个人不在你的工作区里。";
    case "owner_is_not_a_member":
      return en ? "The owner already has access." : "归属人本来就有访问权限。";
    case "project_owner_required":
      return en ? "Only the project owner can change this." : "只有项目归属人能改。";
    default:
      return en ? "That change could not be saved." : "这项改动没有保存成功。";
  }
}
