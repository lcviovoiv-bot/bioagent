"use client";

import type { DragEvent, ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Bell,
  Check,
  ChevronDown,
  Ellipsis,
  FileText,
  LayoutGrid,
  PanelLeft,
  Plus,
  Search,
  Settings,
  Upload,
  X,
} from "lucide-react";
import { authHeaders } from "@/lib/client-auth";
import { currentLoginHref } from "@/lib/auth/next-path";
import { cn } from "@/lib/utils";
import { WorkbenchProjectId } from "../project-context";
import { describeDuplicates, uploadFiles } from "@/lib/uploads/client";
import { attachUploadedFilesToConversation, setConversationUploadPending } from "@/lib/uploads/composer-events";
import { UploadProgressPanel } from "@/components/workbench/UploadProgressPanel";
import {
  DRIVE_FILE_MIME,
  DriveFileRow,
  HResizer,
  IconButton,
  Rail,
  ProjectNameContext,
  SectionBar,
  type RailKey,
  useDragSplitPercent,
  useDragWidth,
} from "@/components/workbench/biomni/shell";
import { BIOMNI_LAYOUT } from "@/components/workbench/biomni/layout-spec";
import {
  AccountMenu,
  CommandPalette,
  HelpMenu,
  ProjectMenu,
  ProjectPicker,
  RenameDialog,
  ReportBugPanel,
  TaskMenu,
  WhatsNewDialog,
  rectOf,
  type AnchorRect,
} from "@/components/workbench/biomni/overlays";
import { useI18n, T } from "@/lib/i18n";
import { cleanDisplayName } from "@/lib/display-name";
import { ProjectSharePopover } from "./ProjectSharePopover";
import { OrgChangelogBell } from "@/components/settings/OrgChangelogBell";
import { useSwarmPolling } from "@/components/swarm/use-swarm-polling";
import { useClientRuntimeFlags } from "@/components/workbench/biomni/runtime-flags";
import { ProUpgradeDialog } from "@/components/workbench/biomni/pro-upgrade-dialog";
import { QuotaBanner } from "@/components/workbench/biomni/task/QuotaBanner";
import { upgradeIntent, type UpgradeEntryPoint } from "@/components/billing/upgrade-entry";
import { childTasksProgress } from "@/lib/agent/swarm/child-counts";
import { refetchIntervalFor, type SwarmSessionView } from "@/lib/agent/swarm/polling";

/* ---------------------------------------------------------------- *
 * 侧栏数据（任务 / 云盘）—— 所有页面共用，放这里只拉一次
 * ---------------------------------------------------------------- */

export type SidebarTask = {
  id: string;
  conversationId: string;
  planId: string;
  title: string;
  status: string;
  pipelineId: string;
  projectId?: string;
  /** 侧栏任务分组（`ProjectTaskGroup.id`）；空/缺省＝未分组。 */
  groupId?: string;
  createdAt: string;
  /** 本轮已答完且没有仍在执行的任务：归到「已完成」，不再占「等待输入」。 */
  done?: boolean;
  /**
   * Captured Biomni Lab archives keep English compact ages (`2d ago`) even on
   * the zh chrome surface. When set, prefer this over live formatRelative.
   */
  ageLabel?: string;
  /** 共享任务的角色（`/api/conversations` 给出）；非 owner 的行在侧栏不能再改名/删除。 */
  role?: "owner" | "editor" | "viewer";
  /** 来自项目共享（成员或工作区可见）。 */
  shared?: boolean;
  /** Swarm 子任务树统计（由 `/api/conversations` 或 `child-tree` 轮询回填）。 */
  descendant_count?: number | null;
  child_count?: number | null;
  active_descendant_count?: number | null;
  active_child_count?: number | null;
};

/** 侧栏任务分组（对齐上游 `projects/{p}/groups`）。 */
export type SidebarGroup = { id: string; name: string; position: number };

/** 云盘「Project results」里的一条已发布结果（`/api/projects/{p}/results/publications`）。 */
export type SidebarPublication = { id: string; name: string; relPath: string; version: number };

/** 待处理的结果提案（`/api/projects/{p}/results/proposals`），id = ProjectFile.id。 */
export type SidebarProposal = { id: string; name: string; relPath: string; previouslyPublished?: boolean };

/**
 * 侧栏分组拖拽排序的私有载荷。用私有 MIME：分组 id 掉进编辑器或终端只是噪声，
 * 而且默认的 `text/plain` 会让浏览器按文本拖拽处理，落点判定更乱。
 */
const GROUP_DRAG_MIME = "application/x-bioagent-task-group";

export type ListedFile = {
  id?: string;
  name: string;
  /** 项目内相对路径（`<uid>/<pid>/in/<stored>`）：搜索命中要靠它定位到具体文件。 */
  relPath?: string;
  /** 文件所属项目：命令面板「仅此项目」用它做真实过滤。 */
  projectId?: string;
  size?: number;
  createdAt?: string;
  /** See SidebarTask.ageLabel. */
  ageLabel?: string;
};

export function relativeTime(iso?: string): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const diff = Date.now() - t;
  const min = Math.floor(diff / 60000);
  if (min < 1) return "刚刚";
  if (min < 60) return `${min} 分钟前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} 小时前`;
  return `${Math.floor(hr / 24)} 天前`;
}

const RAIL_HREF: Record<RailKey, string> = {
  projects: "/new",
  skills: "/skills",
  pipelines: "/pipelines",
};

/** 侧栏折叠状态存本地，刷新 / 换页后保持用户上次的选择 */
/**
 * 模块内缓存：客户端路由切换会重建整个外壳，先读缓存让新实例首帧就是正确的宽度，
 * 不必等 effect 跑完再收一次。服务端渲染时它始终是 null，所以首屏仍是展开态。
 */
let sidebarCollapsedCache: boolean | null = null;

/* ---------------------------------------------------------------- *
 * 应用外壳：60px 图标栏 + 可拖拽侧栏 + 主内容槽
 * ---------------------------------------------------------------- */

export function BioAgentShell({
  activeRail,
  children,
  variant = "project",
  onOpenFile,
  compactSidebarOnMobile = false,
  hideSidebar = false,
  capturedTasks,
  capturedFiles,
  capturedProjectName,
  capturedDoneCollapsed,
  initialSidebarWidth = BIOMNI_LAYOUT.sidebarWidthPx,
  capturedFlatTasks = false,
  selectedProjectId,
  activeOwnedTask,
  agentSwarmEnabled,
}: {
  activeRail: RailKey;
  children: ReactNode;
  /**
   * project —— 已进入某个项目：标题显示项目名，任务栏带「新建任务」，云盘带两个 tab
   * picker  —— 尚未选项目：标题显示「选择项目」，任务栏无新建按钮，云盘不带 tab
   */
  variant?: "project" | "picker";
  onOpenFile?: (name: string) => void;
  compactSidebarOnMobile?: boolean;
  hideSidebar?: boolean;
  /** Read-only replay: override the API-backed sidebar with captured data. */
  capturedTasks?: SidebarTask[];
  capturedFiles?: ListedFile[];
  capturedProjectName?: string;
  capturedDoneCollapsed?: boolean;
  initialSidebarWidth?: number;
  capturedFlatTasks?: boolean;
  selectedProjectId?: string;
  activeOwnedTask?: { id: string; title: string };
  agentSwarmEnabled?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  /** /files?previewFile=xxx 正在展示的文件：云盘栏同步高亮，避免左右两边各说各话 */
  const activePreviewFile = searchParams.get("previewFile");
  const { t, formatRelative, locale } = useI18n();
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  /** 桌面侧栏是否收起：收起后只留 44px 窄条，点里面的按钮再展开 */
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => sidebarCollapsedCache ?? false);

  const [tasks, setTasks] = useState<SidebarTask[]>(capturedTasks ?? []);
  const [files, setFiles] = useState<ListedFile[]>(capturedFiles ?? []);
  const [initials, setInitials] = useState("CL");
  const [sidebarReady, setSidebarReady] = useState(Boolean(capturedTasks || capturedFiles || capturedProjectName));
  const [profile, setProfile] = useState<{ name: string; email: string }>({
    name: "",
    email: "",
  });
  const [project, setProject] = useState<{ id: string; name: string; role?: string } | null>(
    capturedProjectName ? { id: "captured", name: capturedProjectName } : null,
  );
  const [tasksCollapsed, setTasksCollapsed] = useState(false);
  /**
   * 已完成区折叠状态：`null` = 用户还没表态（走 `doneCollapsedNow` 的自动判定）。
   *
   * 不写成 `useState(true)` + effect 里 `setDoneCollapsed(false)`：在 effect 里同步
   * setState 会连跳两级渲染（`react-hooks/set-state-in-effect`）。把「默认值」做成
   * 纯推导，自动展开就只需一次渲染，且用户手动收起后 `null` 变成显式 false/true，
   * 自动判定再也不覆盖他。
   */
  const [doneCollapsed, setDoneCollapsed] = useState<boolean | null>(capturedDoneCollapsed ?? null);
  const [driveCollapsed, setDriveCollapsed] = useState(false);
  const [driveTab, setDriveTab] = useState<"uploads" | "results">("uploads");
  /** 侧栏任务分组：空数组＝这个项目还没建过分组，任务全在「等待输入」区。 */
  const [groups, setGroups] = useState<SidebarGroup[]>([]);
  /** 侧栏分组拖拽排序：正在拖的组 / 当前悬停的落点（只用来画插入线）。 */
  const [draggingGroupId, setDraggingGroupId] = useState<string | null>(null);
  const [groupDropTargetId, setGroupDropTargetId] = useState<string | null>(null);
  /** 云盘 Project results：已发布结果 + 待处理提案，进 tab 时才拉。 */
  const [publications, setPublications] = useState<SidebarPublication[]>([]);
  const [proposals, setProposals] = useState<SidebarProposal[]>([]);
  const [resultsBusy, setResultsBusy] = useState(false);
  const [resultsError, setResultsError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  /** 上一次上传的内容云盘里已有：解释为什么列表没有新增条目，并高亮被顶到前面的那一行。 */
  const [uploadNotice, setUploadNotice] = useState("");
  const [highlightFileId, setHighlightFileId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** 云盘列表的滚动容器：命中去重后把对应行滚进可视区。 */
  const driveListRef = useRef<HTMLDivElement>(null);

  const [cmdkOpen, setCmdkOpen] = useState(false);
  const [pickerAnchor, setPickerAnchor] = useState<AnchorRect | null>(null);
  const [projectAnchor, setProjectAnchor] = useState<AnchorRect | null>(null);
  const [accountAnchor, setAccountAnchor] = useState<AnchorRect | null>(null);
  const [projectDialog, setProjectDialog] = useState<"rename" | "delete" | null>(null);
  const [projectDraft, setProjectDraft] = useState("");
  const [projectError, setProjectError] = useState("");
  const [menu, setMenu] = useState<{ task: SidebarTask; anchor: AnchorRect } | null>(null);
  const [renaming, setRenaming] = useState<SidebarTask | null>(null);
  const [taskActionError, setTaskActionError] = useState("");
  const deletingTaskIdsRef = useRef<Set<string>>(new Set());
  const [helpAnchor, setHelpAnchor] = useState<AnchorRect | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  /** 「最新动态」是就地弹窗：没有 /workbench/whats-new 路由，跳过去只会落空。 */
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [upgradeDialog, setUpgradeDialog] = useState<{ open: boolean; entryPoint: UpgradeEntryPoint }>({
    open: false,
    entryPoint: "settings",
  });
  const openUpgrade = useCallback((entryPoint: UpgradeEntryPoint) => {
    const intent = upgradeIntent(entryPoint);
    setUpgradeDialog({ open: true, entryPoint: intent.entryPoint });
  }, []);

  useEffect(() => {
    const onOpenUpgrade = (event: Event) => {
      const detail = (event as CustomEvent<{ entryPoint?: UpgradeEntryPoint }>).detail;
      openUpgrade(detail?.entryPoint ?? "settings");
    };
    window.addEventListener("bioagent:open-upgrade", onOpenUpgrade);
    return () => window.removeEventListener("bioagent:open-upgrade", onOpenUpgrade);
  }, [openUpgrade]);

  const runtimeFlags = useClientRuntimeFlags(
    agentSwarmEnabled !== undefined ? { agentSwarm: agentSwarmEnabled } : undefined,
  );
  const isCapturedShell = Boolean(capturedTasks || capturedFiles || capturedProjectName);
  const activeConversationId = /^\/workbench\/t\/([^/?#]+)/.exec(pathname || "")?.[1] ?? "";
  const swarmTreePollEnabled =
    (agentSwarmEnabled !== undefined ? agentSwarmEnabled : runtimeFlags.agentSwarm) &&
    !isCapturedShell &&
    Boolean(activeConversationId) &&
    activeConversationId !== "draft";
  const [sidebarTreeInterval, setSidebarTreeInterval] = useState<number | false>(false);
  const sidebarTreePoll = useSwarmPolling<{
    root?: SwarmSessionView | null;
    nodes?: SwarmSessionView[];
    descendant_count?: number;
    active_child_count?: number;
  }>({
    url: swarmTreePollEnabled
      ? `/api/agent/${encodeURIComponent(activeConversationId)}/child-tree`
      : null,
    interval: sidebarTreeInterval,
    enabled: swarmTreePollEnabled,
    fetcher: async (url, signal) => {
      const res = await fetch(url, { signal, headers: { Accept: "application/json", ...authHeaders() } });
      if (!res.ok) throw new Error(`http_${res.status}`);
      return (await res.json()) as unknown;
    },
    parse: (raw) => {
      if (!raw || typeof raw !== "object") return null;
      const body = raw as {
        tree?: {
          root?: SwarmSessionView | null;
          nodes?: SwarmSessionView[];
          descendant_count?: number;
          active_child_count?: number;
        };
        root?: SwarmSessionView | null;
        nodes?: SwarmSessionView[];
        descendant_count?: number;
        active_child_count?: number;
      };
      const tree = body.tree && typeof body.tree === "object" ? body.tree : body;
      return {
        root: tree.root ?? null,
        nodes: Array.isArray(tree.nodes) ? tree.nodes : [],
        descendant_count: typeof tree.descendant_count === "number" ? tree.descendant_count : 0,
        active_child_count: typeof tree.active_child_count === "number" ? tree.active_child_count : 0,
      };
    },
  });

  useEffect(() => {
    setSidebarTreeInterval(
      sidebarTreePoll.data ? refetchIntervalFor("child-tree", sidebarTreePoll.data) : false,
    );
  }, [sidebarTreePoll.data]);

  const sidebar = useDragWidth(initialSidebarWidth, BIOMNI_LAYOUT.sidebarMinPx, BIOMNI_LAYOUT.sidebarMaxPx);
  /** 任务/云盘竖向对半：与存档 `height: 50%` + `height: 50%` 一致；拖拽改百分比。 */
  const drive = useDragSplitPercent(50, 18, 82, "bioagent.sidebar.drivePercent");

  // The sidebar always starts expanded after a page load. A previous session's
  // collapsed preference must not make the navigation disappear on its own.
  // An explicit click / Ctrl+B still collapses it for the current app session.
  useEffect(() => {
    sidebarCollapsedCache = false;
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      sidebarCollapsedCache = next;
      return next;
    });
  }, []);

  const latestLoad = useRef(0);
  const load = useCallback(async () => {
    const request = ++latestLoad.current;
    if (capturedTasks || capturedFiles || capturedProjectName) {
      if (capturedTasks) setTasks(capturedTasks);
      if (capturedFiles) setFiles(capturedFiles);
      if (capturedProjectName) setProject({ id: "captured", name: capturedProjectName });
      setSidebarReady(true);
      return;
    }
    try {
      const [meRes, tasksRes] = await Promise.all([
        fetch("/api/auth/me", { headers: authHeaders() }),
        fetch("/api/conversations" + (selectedProjectId ? "?projectId=" + encodeURIComponent(selectedProjectId) : ""), { headers: authHeaders(), cache: "no-store" }),
      ]);
      if (request !== latestLoad.current) return;
      if (meRes.status === 401) {
        // 会话过期：当前地址整段（pathname + query + hash）带进 next，重新登录
        // 后回到原任务页。只 replace("/login") 的话深链在登录后丢失，用户看到
        // 的是首页 —— 数据没丢，是地址丢了。
        // signOut（下方）跳纯 /login 是对的：退出就是要离开当前上下文。
        router.replace(currentLoginHref());
        return;
      }
      if (meRes.ok) {
        const me = await meRes.json();
        const nick: string = me?.user?.nickname ?? "";
        const mail: string = me?.user?.email ?? "";
        setProfile({ name: cleanDisplayName(nick) || mail.split("@")[0] || "CL", email: mail });
        setInitials(cleanDisplayName(nick).slice(0, 2).toUpperCase() || "CL");
      }
      // 后端 500 / 会话过期时不要把侧栏静默清空：空侧栏看起来就是「会话没保存」。
      // 保留上一次的数据，并把失败原因显示出来（taskActionError 8 秒后自动消失）。
      if (!tasksRes.ok) {
        setTaskActionError(
          locale === "en"
            ? `Could not load tasks (HTTP ${tasksRes.status}).`
            : `任务列表加载失败（HTTP ${tasksRes.status}），请稍后重试`,
        );
      }
      const rawTaskRows: SidebarTask[] = tasksRes.ok ? (await tasksRes.json()).tasks ?? [] : [];
      const taskRows = rawTaskRows.filter((row) => !deletingTaskIdsRef.current.has(row.conversationId || row.id));
      const taskProjectId = activeConversationId && taskRows.find(row => row.conversationId === activeConversationId)?.projectId;
      const projectId = selectedProjectId || taskProjectId;
      if (!projectId && tasksRes.ok) {
        setTasks(taskRows);
      }
      const projectsRes = await fetch("/api/projects" + (projectId ? "?projectId=" + encodeURIComponent(projectId) : ""),
        { headers: authHeaders(), cache: "no-store" });
      if (request !== latestLoad.current) return;
      if (projectsRes.ok) {
        const data = await projectsRes.json();
        if (request !== latestLoad.current) return;
        // 云盘列表去重：同一份内容被重复上传/登记时只保留最新一条。
        const seen = new Set<string>();
        const unique = (Array.isArray(data.files) ? (data.files as ListedFile[]) : []).filter((file) => {
          const key = `${file.name}:${file.size ?? 0}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        setFiles(unique);
        if (data?.project?.id) {
          setProject({ id: data.project.id, name: data.project.name, role: data.role ?? "owner" });
        }
        const liveTaskRows = taskRows.filter((row) => !deletingTaskIdsRef.current.has(row.conversationId || row.id));
        // 未归属项目的会话（`sessions/create` 建出来的快速任务）在任何项目视图下都要
        // 留下：它们本来就不属于某个项目，用 `row.projectId === projectId` 二次过滤
        // 会把它们永久隐藏，看起来就是「最近会话没保存」。
        // 拉取失败时不动 tasks：留着上一次的列表比清空更接近真实。
        if (tasksRes.ok) {
          setTasks(projectId ? liveTaskRows.filter((row) => !row.projectId || row.projectId === projectId) : liveTaskRows);
        }
      } else if (projectId) {
        setProject(null);
        setFiles([]);
        setTasks([]);
        setTaskActionError(
          locale === "en"
            ? `Could not load the project (HTTP ${projectsRes.status}).`
            : `项目信息加载失败（HTTP ${projectsRes.status}），任务列表可能不完整`,
        );
      }
    } catch (error) {
      // 侧栏数据缺失不影响主内容，但必须留痕：静默 catch 会把「后端挂了」变成
      // 用户眼里的「最近的会话没保存」。
      console.error("[biomni-shell]", error);
      setTaskActionError(locale === "en" ? "Could not load the sidebar." : "侧栏加载失败，请检查网络后重试");
    } finally {
      setSidebarReady(true);
    }
  }, [activeConversationId, capturedFiles, capturedProjectName, capturedTasks, locale, router, selectedProjectId]);

  useEffect(() => {
    void load();
    // 新建 / 删除会话后由其它模块派发该事件；没有它侧栏要整页刷新才看得到新会话。
    const refresh = () => void load();
    window.addEventListener("bioagent:sessions-changed", refresh);
    return () => window.removeEventListener("bioagent:sessions-changed", refresh);
  }, [pathname, load]);

  /** 任务分组列表：与任务 feed 分开拉，分组变动不需要重跑整个侧栏。 */
  const loadGroups = useCallback(async () => {
    const pid = project?.id;
    if (!pid || pid === "captured") {
      setGroups([]);
      return;
    }
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(pid)}/groups`, {
        headers: authHeaders(),
        cache: "no-store",
      });
      if (!res.ok) return;
      const body = (await res.json().catch(() => null)) as { groups?: unknown } | null;
      if (!Array.isArray(body?.groups)) return;
      setGroups(
        (body!.groups as SidebarGroup[]).filter(
          (row) => !!row && typeof row.id === "string" && typeof row.name === "string",
        ),
      );
    } catch {
      /* 分组缺失时任务仍按「等待输入」显示，不阻塞侧栏 */
    }
  }, [project?.id]);

  useEffect(() => {
    void loadGroups();
  }, [loadGroups, pathname]);

  /** Project results：已发布结果 + 待处理提案（进 tab 才拉，云盘默认是 uploads）。 */
  const loadResults = useCallback(async () => {
    const pid = project?.id;
    if (!pid || pid === "captured") return;
    try {
      const [pubRes, propRes] = await Promise.all([
        fetch(`/api/projects/${encodeURIComponent(pid)}/results/publications`, {
          headers: authHeaders(),
          cache: "no-store",
        }),
        fetch(`/api/projects/${encodeURIComponent(pid)}/results/proposals`, {
          headers: authHeaders(),
          cache: "no-store",
        }),
      ]);
      const pubBody = pubRes.ok ? ((await pubRes.json().catch(() => null)) as { publications?: SidebarPublication[] } | null) : null;
      const propBody = propRes.ok ? ((await propRes.json().catch(() => null)) as { proposals?: SidebarProposal[] } | null) : null;
      setPublications(Array.isArray(pubBody?.publications) ? pubBody!.publications : []);
      setProposals(Array.isArray(propBody?.proposals) ? propBody!.proposals : []);
      setResultsError(pubRes.ok && propRes.ok ? "" : locale === "en" ? "Could not load results." : "结果加载失败。");
    } catch {
      setResultsError(locale === "en" ? "Could not load results." : "结果加载失败。");
    }
  }, [locale, project?.id]);

  useEffect(() => {
    if (driveTab !== "results") return;
    setResultsBusy(true);
    void loadResults().finally(() => setResultsBusy(false));
  }, [driveTab, loadResults]);

  /** 发布 / 忽略提案、取消发布：全部走真接口，成功后重拉两个列表。 */
  const actOnProposal = useCallback(
    async (proposalId: string, action: "publish" | "dismiss") => {
      const pid = project?.id;
      if (!pid || pid === "captured") return;
      setResultsBusy(true);
      setResultsError("");
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(pid)}/results/proposals/${encodeURIComponent(proposalId)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ action }),
        });
        if (!res.ok) {
          // 拖拽/点错的常见落点：拖上来的是用户上传（`in/`），发布接口按 400
          // `not_a_result` 拒绝。静默失败会让人以为"拖了但没反应"。
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          setResultsError(
            body?.error === "not_a_result"
              ? locale === "en" ? "Only task results can be published." : "只有任务产物可以发布。"
              : locale === "en" ? "That result could not be published." : "这条结果发布失败。",
          );
          return;
        }
        await loadResults();
      } finally {
        setResultsBusy(false);
      }
    },
    [loadResults, locale, project?.id],
  );

  const unpublishResult = useCallback(
    async (publicationId: string) => {
      const pid = project?.id;
      if (!pid || pid === "captured") return;
      setResultsBusy(true);
      try {
        await fetch(`/api/projects/${encodeURIComponent(pid)}/results/publications/${encodeURIComponent(publicationId)}`, {
          method: "DELETE",
          headers: authHeaders(),
        });
        await loadResults();
      } finally {
        setResultsBusy(false);
      }
    },
    [loadResults, project?.id],
  );

  useEffect(() => {
    const refresh = () => void load();
    window.addEventListener("bioagent:files-changed", refresh);
    if (selectedProjectId) window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("bioagent:files-changed", refresh);
      window.removeEventListener("focus", refresh);
      latestLoad.current++;
    };
  }, [load, selectedProjectId]);

  /**
   * 拖拽发布：云盘里的文件行拖到「Project results」页签或结果区即发布。
   * 上游空态原话就是 "Drag results here to publish them"，只给按钮的话这句
   * 提示就是在教用户做一件做不到的事。
   *
   * 只接受自家的 `DRIVE_FILE_MIME`：从桌面拖进来的文件是 `<input type=file>`
   * 那条上传路径，混在这里会被当成"发布一个还不存在的产物"。
   */
  const [resultDropActive, setResultDropActive] = useState(false);
  const publishDroppedFile = useCallback(
    (event: DragEvent) => {
      const fileId = event.dataTransfer.getData(DRIVE_FILE_MIME);
      if (!fileId) return;
      event.preventDefault();
      event.stopPropagation();
      setResultDropActive(false);
      setDriveTab("results");
      void actOnProposal(fileId, "publish");
    },
    [actOnProposal],
  );
  const resultDropProps = {
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes(DRIVE_FILE_MIME)) return;
      // preventDefault 是 drop 生效的前提；只在自家载荷上拦，别抢文件上传。
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      setResultDropActive(true);
    },
    onDragLeave: () => setResultDropActive(false),
    onDrop: publishDroppedFile,
  };

  const canManageProject = project?.role === "owner" || project?.role === "admin" || project?.id === "captured";
  const canUsePersonalActions = project?.role === "owner" || (!selectedProjectId && !project?.role);
  const currentOwnRow = tasks.find(task => !task.shared && task.conversationId === activeConversationId && task.projectId === project?.id);
  const shareTask = currentOwnRow
    ? { id: currentOwnRow.conversationId, title: currentOwnRow.title }
    : project?.id === selectedProjectId && activeOwnedTask?.id === activeConversationId ? activeOwnedTask : undefined;

  /** 抓取页里项目名：已选项目用项目名，未选项目时是英文默认名「Quick Tasks」 */
  const driveHref = selectedProjectId ? "/files?projectId=" + encodeURIComponent(selectedProjectId) : "/files";
  const projectLabel =
    variant === "picker" ? t("sidebar.selectProject") : (project?.name === "默认项目" ? (locale === "en" ? "Quick Tasks" : "快速任务") : (project?.name ?? t("sidebar.quickTask")));

  // 「等待输入」只留真在等用户的会话；答完的进下方分隔条区域（存档用 h-px+chevron，不是「已完成」标题）。
  // flatTasks 曾把全部任务塞进 awaiting，丢掉分隔条并造成 active 行 ~25px 上移——像素门禁止。
  const awaitingTasks = tasks.filter((task) => !task.done);
  const doneTasks = tasks.filter((task) => task.done);
  /**
   * 任务分组分区（对齐上游 projects/{p}/groups）：分组在前、「等待输入」只留
   * 未分组的任务。空分组照常渲染 —— 刚建完分组必须能立刻看到入口，否则用户
   * 会以为没建成。
   */
  const groupSections = groups.map((group) => ({
    group,
    tasks: awaitingTasks.filter((task) => task.groupId === group.id),
  }));
  const ungroupedAwaiting = awaitingTasks.filter(
    (task) => !task.groupId || !groups.some((group) => group.id === task.groupId),
  );

  /**
   * 已完成区「实际折叠与否」：用户显式选择优先，否则按现场自动判定。
   *
   * 自动判定只覆盖一种场景：**没有任何等待输入的任务、却有历史任务**。这时默认
   * 折叠会把历史藏成「没有」—— 全新登录后所有任务都是 `done: true`，折叠区只剩
   * 一根 1px 分隔线和 12px 箭头，用户看到的就是「历史任务全丢了」。
   *
   * 为什么不是把默认值直接改成不折叠：`doneCollapsed` 的默认值是**归档语义**的
   * 一部分（答完的不再占「等待输入」），回放页也依赖 `capturedDoneCollapsed` 的
   * 值做像素门。自动展开只在「本来就空」的场景生效，一旦用户手动收起，`null` 就
   * 变成显式布尔值，自动判定不再覆盖他。
   *
   * 抓取回放（`capturedTasks`）不参与自动判定：像素门依赖默认折叠。
   */
  const autoExpandDone = !capturedTasks && sidebarReady && doneTasks.length > 0 && ungroupedAwaiting.length === 0;
  const doneCollapsedNow = doneCollapsed ?? !autoExpandDone;

  const renderTask = (task: SidebarTask) => {
    const active = task.conversationId === activeConversationId;
    const counts = childTasksProgress(
      active && sidebarTreePoll.data
        ? {
            descendant_count:
              sidebarTreePoll.data.descendant_count ?? task.descendant_count,
            child_count: task.child_count,
            active_descendant_count:
              sidebarTreePoll.data.active_child_count ?? task.active_descendant_count,
            active_child_count: task.active_child_count,
          }
        : task,
    );
    return (
      <div
        key={task.id}
        role="button"
        tabIndex={0}
        data-testid="project-sidebar-task"
        data-session-id={task.conversationId}
        data-active={active ? "true" : "false"}
        data-done={task.done ? "true" : "false"}
        onClick={() =>
          router.push(`/workbench/t/${encodeURIComponent(task.conversationId)}`)
        }
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            router.push(`/workbench/t/${encodeURIComponent(task.conversationId)}`);
          }
        }}
        className={cn(
          "group ml-2 flex cursor-pointer items-center gap-2 rounded-md border-l-2 px-3 py-1.5 transition-colors duration-500",
          active
            ? "border-primary bg-primary/30 text-foreground hover:bg-primary/40"
            : "border-transparent hover:bg-accent/50",
        )}
      >
        <span
          role="img"
          aria-label={task.done ? (locale === "en" ? "Completed" : "已完成") : (locale === "en" ? "Awaiting your input" : "等待你的输入")}
          title={task.done ? (locale === "en" ? "Completed" : "已完成") : (locale === "en" ? "Awaiting your input" : "等待你的输入")}
          className="inline-flex h-2.5 w-2.5 flex-shrink-0 items-center justify-center"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            className="h-2.5 w-2.5 text-muted-foreground/70"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10" />
          </svg>
        </span>
        {/* 13.3px beats Tailwind text-sm (14px) under Arimo/Noto vs Windows Segoe capture. */}
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[13.3px] leading-5">
          <span className="min-w-0 flex-1 truncate">{task.title}</span>
          {counts.visible ? (
            <span
              data-testid="project-sidebar-task-children-count"
              data-descendant-count={counts.total}
              className="shrink-0 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-primary"
            >
              {counts.done}/{counts.total}
            </span>
          ) : null}
        </span>
        <button
          type="button"
          data-testid="project-sidebar-task-menu"
          onClick={(e) => {
            e.stopPropagation();
            setMenu({ task: task, anchor: rectOf(e.currentTarget) });
          }}
          className={cn(
            "rounded p-0.5 transition-opacity hover:bg-accent focus-visible:opacity-100 group-hover:opacity-100",
            menu?.task.id === task.id ? "opacity-100" : "opacity-0",
          )}
          aria-label={t("sidebar.taskMenu")}
          // 共享任务只读：菜单里的改名 / 删除在服务端会 403，干脆不给半截入口。
          hidden={task.shared === true}
        >
          <Ellipsis className="h-3.5 w-3.5 text-muted-foreground" />
        </button>
        <span className="flex-shrink-0 text-[10.5px] leading-4 text-muted-foreground">
          {task.ageLabel || formatRelative(task.createdAt)}
        </span>
      </div>
    );
  };

  // Ctrl+K / ⌘K 打开命令面板；Ctrl+B / ⌘B 收起或展开侧栏
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === "k") {
        e.preventDefault();
        setCmdkOpen((v) => !v);
      } else if (key === "b") {
        e.preventDefault();
        toggleSidebar();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleSidebar]);

  const renameTask = useCallback(
    async (task: SidebarTask, title: string) => {
      // 共享任务只读（服务端 403）；前端不发这次请求。
      if (task.shared) return;
      await fetch(`/api/conversations/${encodeURIComponent(task.conversationId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ title }),
      });
      await load();
    },
    [load],
  );

  const deleteTask = useCallback(
    async (task: SidebarTask) => {
      setMenu(null);
      // 共享任务只读（服务端 403）；前端不发这次请求。
      if (task.shared) return;
      const taskId = task.conversationId || task.id;
      if (!taskId || deletingTaskIdsRef.current.has(taskId)) return;
      deletingTaskIdsRef.current.add(taskId);
      setTaskActionError("");
      const failure = locale === "en" ? "Could not delete the task. Please try again." : "删除任务失败，请重试。";
      const matchesTarget = (row: SidebarTask) =>
        row.id === task.id || (Boolean(task.conversationId) && row.conversationId === task.conversationId);
      // Optimistically remove immediately so rapid deletions don't leave a stale
      // row in the sidebar while /api/projects reloads (which otherwise causes a
      // repeat click to hit 404).
      let removedIndex = -1;
      setTasks((prev) => {
        removedIndex = prev.findIndex(matchesTarget);
        return removedIndex === -1 ? prev : prev.filter((row) => !matchesTarget(row));
      });
      const restore = () => {
        setTasks((prev) => {
          if (prev.some(matchesTarget)) return prev;
          const next = [...prev];
          if (removedIndex >= 0 && removedIndex <= next.length) next.splice(removedIndex, 0, task);
          else next.unshift(task);
          return next;
        });
      };
      try {
        const response = await fetch(`/api/conversations/${encodeURIComponent(taskId)}`, {
          method: "DELETE",
          headers: authHeaders(),
        });
        // 404 means the conversation is already gone on the server; keep it
        // removed and reconcile rather than leaving a ghost row behind.
        if (!response.ok && response.status !== 404) {
          const data = (await response.json().catch(() => null)) as { error?: unknown } | null;
          const message = typeof data?.error === "string" ? data.error : failure;
          restore();
          setTaskActionError(message);
          window.alert(message);
          return;
        }
      } catch {
        restore();
        setTaskActionError(failure);
        window.alert(failure);
        return;
      } finally {
        deletingTaskIdsRef.current.delete(taskId);
      }
      if (task.conversationId && task.conversationId === activeConversationId) router.push("/new");
      await load();
    },
    [activeConversationId, load, locale, router],
  );

  const moveTaskToProject = useCallback(
    async (task: SidebarTask, projectId: string) => {
      setMenu(null);
      if (!task.conversationId) return;
      await fetch(`/api/conversations/${encodeURIComponent(task.conversationId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ projectId }),
      });
      await load();
      router.refresh();
    },
    [load, router],
  );

  /** 任务移进分组（`groupId = ""` 即移出分组），只动归属不碰运行状态。 */
  const moveTaskToGroup = useCallback(
    async (task: SidebarTask, groupId: string) => {
      setMenu(null);
      if (!task.conversationId || task.shared) return;
      const response = await fetch(`/api/conversations/${encodeURIComponent(task.conversationId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ groupId }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        setTaskActionError(
          body?.error === "group_not_found"
            ? locale === "en" ? "That group no longer exists." : "该分组已不存在。"
            : locale === "en" ? "Could not move the task." : "任务未移动。",
        );
        return;
      }
      setTaskActionError("");
      await Promise.all([load(), loadGroups()]);
    },
    [load, loadGroups, locale],
  );

  /**
   * 分组拖拽排序（对齐上游 `POST /groups/reorder`）。
   *
   * 先把本地顺序挪好再发请求：拖完立刻看到结果，网络慢的时候也不会"回弹一下
   * 再跳回去"。请求成功后以后端返回的顺序为准（别的标签页可能同时在改）。
   */
  const reorderGroups = useCallback(
    async (draggedId: string, targetId: string) => {
      if (!draggedId || draggedId === targetId) return;
      const pid = project?.id;
      if (!pid || pid === "captured") return;
      const current = groups.map((group) => group.id);
      const from = current.indexOf(draggedId);
      const to = current.indexOf(targetId);
      if (from < 0 || to < 0) return;
      const next = [...current];
      next.splice(from, 1);
      next.splice(to, 0, draggedId);
      setGroups((prev) =>
        next
          .map((id, index) => {
            const row = prev.find((group) => group.id === id);
            return row ? { ...row, position: index } : null;
          })
          .filter((row): row is SidebarGroup => row !== null),
      );
      try {
        const response = await fetch(`/api/projects/${encodeURIComponent(pid)}/groups/reorder`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body: JSON.stringify({ order: next }),
        });
        if (!response.ok) {
          setTaskActionError(locale === "en" ? "Group order was not saved." : "分组顺序未保存。");
          return;
        }
        const body = (await response.json().catch(() => null)) as { groups?: unknown } | null;
        if (Array.isArray(body?.groups)) setGroups(body!.groups as SidebarGroup[]);
      } finally {
        await loadGroups();
      }
    },
    [groups, loadGroups, locale, project?.id],
  );

  /** 项目重命名 —— 标题直接跟后端名字走，改完立刻刷新 */
  const renameProject = useCallback(
    async (name: string) => {
      if (!project?.id || !name.trim()) return;
      const response = await fetch(`/api/projects/${encodeURIComponent(project.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ name: name.trim() }),
      });
      if (!response.ok) {
        setProjectError(locale === "en" ? "Project name could not be saved." : "项目名称未保存。");
        return;
      }
      setProjectDialog(null);
      await load();
    },
    [project?.id, load, locale],
  );

  const deleteProject = useCallback(async () => {
    if (!project?.id) return;
    const response = await fetch(`/api/projects/${encodeURIComponent(project.id)}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    if (!response.ok) {
      const detail = await response.json().catch(() => ({}));
      setProjectError(detail.error === "project_has_other_members_content"
        ? (locale === "en" ? "Another member still owns tasks or files in this project." : "项目中还有其他成员的任务或文件，暂时无法删除。")
        : response.status === 409
        ? (locale === "en" ? "The project has unfinished work." : "项目中仍有未完成的任务。")
        : (locale === "en" ? "Project could not be deleted." : "项目未删除。"));
      return;
    }
    setProjectDialog(null);
    router.push("/new");
    await load();
  }, [project?.id, load, router, locale]);

  const signOut = useCallback(async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST", headers: authHeaders() });
    } catch {
      /* 网络异常也让用户回到登录页 */
    }
    router.replace("/login");
  }, [router]);

  const handleUpload = useCallback(
    async (list: FileList | File[]) => {
      const candidates = Array.from(list).filter((f) => f.size > 0 && !f.name.startsWith("."));
      if (!candidates.length) {
        setUploadError("未选中可上传文件");
        return;
      }
      setUploading(true);
      setUploadError("");
      setUploadNotice("");
      const uploadId = crypto.randomUUID();
      if (activeConversationId) setConversationUploadPending(activeConversationId, uploadId, true);
      try {
        // Upload into the project this view is showing, not the oldest one. A
        // shared read-only project refuses the write (403) instead of silently
        // dropping the file into the owner's default project.
        const targetProjectId = project?.id && project.id !== "captured" ? project.id : undefined;
        const result = await uploadFiles(candidates, { projectId: targetProjectId });
        if (activeConversationId) attachUploadedFilesToConversation(activeConversationId, result.uploaded);
        if (result.uploaded.length) await load();
        // 内容去重命中时服务端不会新增条目，只会把原记录顶到最前：这里把话说清楚，
        // 并把那一行滚进可视区，免得「上传成功但列表没变」被当成失败。
        const notice = describeDuplicates(result.uploaded);
        setUploadNotice(notice);
        const bumpedId = result.uploaded.find((file) => file.duplicate && file.id)?.id;
        if (notice && bumpedId) {
          setHighlightFileId(bumpedId);
          window.setTimeout(() => {
            // 列表刚刷新完，等 React 提交这一帧再找行。
            const row = driveListRef.current?.querySelector(`[data-file-id="${bumpedId}"]`);
            row?.scrollIntoView({ block: "nearest" });
          }, 80);
        }
        if (result.failed.length) {
          setUploadError(result.failed.slice(0, 3).map((f) => `${f.name}：${f.error}`).join("；"));
        }
      } finally {
        if (activeConversationId) setConversationUploadPending(activeConversationId, uploadId, false);
        setUploading(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    },
    [load, activeConversationId, project?.id],
  );

  // 提示和高亮都不该长期占位：看到就够了，随后自己让开。
  useEffect(() => {
    if (!uploadNotice) return;
    const timer = window.setTimeout(() => setUploadNotice(""), 8000);
    return () => window.clearTimeout(timer);
  }, [uploadNotice]);

  useEffect(() => {
    if (!highlightFileId) return;
    const timer = window.setTimeout(() => setHighlightFileId(null), 4000);
    return () => window.clearTimeout(timer);
  }, [highlightFileId]);

  useEffect(() => {
    if (!taskActionError) return;
    const timer = window.setTimeout(() => setTaskActionError(""), 8000);
    return () => window.clearTimeout(timer);
  }, [taskActionError]);

  return (
    <div className="flex h-screen w-full overflow-hidden bg-background">
      {compactSidebarOnMobile && (
        <button type="button" aria-label={t("sidebar.sidebar")} aria-expanded={mobileSidebarOpen} onClick={() => setMobileSidebarOpen((open) => !open)} className="fixed right-3 top-3 z-50 rounded-md border border-border bg-card p-2 text-foreground shadow-sm md:hidden">
          <PanelLeft className="h-4 w-4" />
        </button>
      )}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        disabled={uploading}
        onChange={(e) => {
          if (e.target.files?.length) void handleUpload(e.target.files);
        }}
      />
      <div className="shrink-0">
        <Rail
          active={activeRail}
          onSelect={(key) => router.push(RAIL_HREF[key])}
          initials={initials}
          onHelp={setHelpAnchor}
          onAccount={setAccountAnchor}
        />
      </div>

      {/* 侧栏：外层负责 320→0 的宽度过渡，内容绝对定位并在收起时淡出。
          抓取页收起后只剩 60px rail（没有额外窄条），展开靠 Ctrl+B / 折叠按钮。 */}
      <div
        id="bioagent-sidebar"
        data-collapsed={sidebarCollapsed ? "true" : undefined}
        className={cn(
          "relative overflow-hidden transition-all duration-300 ease-in-out",
          // 手机端有独立抽屉的页面：抽屉关闭时整块隐藏，打开时浮在内容上方。
          hideSidebar ? "hidden" : compactSidebarOnMobile && !mobileSidebarOpen ? "hidden md:block" : "block",
          compactSidebarOnMobile && mobileSidebarOpen
            ? "absolute left-[60px] top-0 z-40 md:relative md:left-auto"
            : undefined,
        )}
        style={{
          width:
            sidebarCollapsed && !(compactSidebarOnMobile && mobileSidebarOpen)
              ? 0
              : sidebar.width,
        }}
      >
        <div className="relative h-screen" style={{ width: sidebar.width }}>
          <div
            className={cn(
              "absolute inset-0 transition-opacity duration-200",
              sidebarCollapsed ? "pointer-events-none opacity-0" : "opacity-100",
            )}
          >
            <div className="flex h-screen w-full flex-col border-r border-sidebar-border bg-sidebar shadow-2xl">
        {/* 项目选择器 */}
        <div className="flex min-w-0 flex-shrink-0 items-center justify-between gap-2 px-4 pb-3 pt-5">
          <button
            type="button"
            role="combobox"
            aria-controls="project-switcher-options"
            aria-expanded={pickerAnchor ? "true" : "false"}
            aria-haspopup="dialog"
            aria-label={t("sidebar.selectProject")}
            data-state={pickerAnchor ? "open" : "closed"}
            onClick={(e) => setPickerAnchor(rectOf(e.currentTarget))}
            className="-ml-2 flex h-auto min-w-0 flex-1 items-center justify-between gap-1 rounded-md border border-transparent bg-transparent px-2 py-2 transition-colors hover:border-border/50 hover:bg-accent/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
          >
            <div className="flex min-w-0 flex-1 flex-col items-start">
              <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
                {t("sidebar.project")}
              </span>
              <div className="flex min-w-0 max-w-full items-center gap-1.5">
                <span
                  className="block min-w-0 overflow-hidden text-xl font-display font-normal leading-7"
                  title={projectLabel}
                >
                  <span className="block whitespace-nowrap overflow-hidden text-ellipsis">
                    {projectLabel}
                  </span>
                </span>
              </div>
            </div>
            <ChevronDown className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
          </button>
          {/* 图标组对齐参考图：公告铃铛（未读带红点）→ 分享 → 项目设置 → 折叠侧栏，
              四个按钮统一 32×32、间距 gap-2。 */}
          <div className="flex items-center gap-2">
            {!isCapturedShell ? <OrgChangelogBell /> : null}
            {variant === "project" && project && project.id !== "captured" &&
              <ProjectSharePopover key={project.id} projectId={project.id} task={shareTask} />}
            {(canUsePersonalActions || canManageProject) && (
            <IconButton
              title={t("sidebar.projectSettings")}
              ariaHasPopup="menu"
              onClick={(e) => setProjectAnchor(rectOf(e.currentTarget))}
              className="h-8 w-8 flex-shrink-0"
            >
              <Settings className="h-4 w-4" />
            </IconButton>)}
            <IconButton
              title={t("sidebar.collapsePanel")}
              ariaExpanded={!sidebarCollapsed}
              ariaControls="bioagent-sidebar"
              ariaKeyshortcuts="Control+B"
              onClick={toggleSidebar}
              // 手机的侧栏是抽屉，收起没有意义，只在桌面端露出这个按钮
              className={compactSidebarOnMobile ? "hidden h-8 w-8 flex-shrink-0 md:inline-flex" : "h-8 w-8 flex-shrink-0"}
            >
              <PanelLeft className="h-4 w-4" />
            </IconButton>
          </div>
        </div>

        {/* 搜索 —— 抓取页：h-9 输入条，Ctrl+K 提示只在 hover/focus 时出现 */}
        <div className="flex shrink-0 gap-2 px-3 pb-3.5">
          <button
            type="button"
            data-testid="sidebar-search-bar"
            aria-label={t("sidebar.searchShortcutLabel")}
            aria-keyshortcuts="Control+K"
            onClick={() => setCmdkOpen(true)}
            className="group flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg bg-input pl-2.5 pr-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground focus-visible:outline-none"
          >
            <Search className="h-[15px] w-[15px] shrink-0" />
            <span className="min-w-0 flex-1 truncate text-left">{t("sidebar.search")}</span>
            <kbd className="pointer-events-none flex h-[22px] items-center gap-0.5 rounded-[5px] border border-border bg-muted px-1.5 font-sans text-xs text-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
              Ctrl+K
            </kbd>
          </button>
        </div>

        {/* 任务 / 云盘：存档为 flex-1 容器内两个 height:50% 面板 + 中间 row-resize。 */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          className="flex min-h-0 flex-col overflow-hidden"
          style={
            tasksCollapsed
              ? { flex: "0 0 auto" }
              : driveCollapsed
                ? { flex: "1 1 0%" }
                : { height: `${100 - drive.percent}%` }
          }
        >
          <SectionBar
            title={t("sidebar.tasks")}
            collapsed={tasksCollapsed}
            onToggle={() => setTasksCollapsed((v) => !v)}
            topBorder
            right={
              <>
                {variant === "project" && canUsePersonalActions && (
                  <button
                    type="button"
                    title={t("sidebar.newTask")}
                    onClick={() => router.push(selectedProjectId ? "/projects/" + encodeURIComponent(selectedProjectId) : "/new")}
                    className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[13px] font-medium transition-colors hover:bg-accent hover:text-accent-foreground"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{t("sidebar.newTask")}</span>
                  </button>
                )}
                <IconButton
                  title={t("sidebar.viewAll")}
                  onClick={() => {
                    // 「查看全部」落到项目任务表；没有项目上下文时退回项目页，
                    // 不再跳到 /new（新建任务与看任务列表是两件事）。
                    if (project && project.id !== "captured") router.push(`/projects/${project.id}/tasks`);
                    else router.push("/workbench/projects");
                  }}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </IconButton>
              </>
            }
          />

          {!tasksCollapsed && (
            <div className="min-h-0 flex-1 overflow-y-auto py-1">
              <div className="mx-2 space-y-0.5">
                {taskActionError && (
                  <div
                    role="alert"
                    data-testid="sidebar-task-error"
                    className="mx-1 mb-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-1.5 text-xs text-rose-600"
                  >
                    {taskActionError}
                  </div>
                )}
                {groupSections.map(({ group, tasks: groupTasks }) => (
                  <div
                    key={group.id}
                    className={cn(
                      "mb-1 rounded-md",
                      // 拖到哪一组就画一条插入线，松手即插到它前面。
                      groupDropTargetId === group.id && draggingGroupId && draggingGroupId !== group.id && "ring-1 ring-primary",
                      draggingGroupId === group.id && "opacity-60",
                    )}
                    data-testid="project-sidebar-group-section"
                    data-group-id={group.id}
                    onDragOver={(event) => {
                      if (!draggingGroupId || draggingGroupId === group.id) return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "move";
                      setGroupDropTargetId(group.id);
                    }}
                    onDragLeave={() => setGroupDropTargetId((current) => (current === group.id ? null : current))}
                    onDrop={(event) => {
                      const dragged = draggingGroupId || event.dataTransfer.getData(GROUP_DRAG_MIME);
                      setGroupDropTargetId(null);
                      setDraggingGroupId(null);
                      if (!dragged) return;
                      event.preventDefault();
                      void reorderGroups(dragged, group.id);
                    }}
                  >
                    <div
                      className="group/header flex w-full cursor-grab items-center gap-1.5 px-3 py-1.5 text-sm text-muted-foreground"
                      // 只有分组标题能拖：任务行本身要留给「拖到别的分组 / 项目」。
                      draggable
                      onDragStart={(event) => {
                        setDraggingGroupId(group.id);
                        event.dataTransfer.setData(GROUP_DRAG_MIME, group.id);
                        event.dataTransfer.setData("text/plain", group.name);
                        event.dataTransfer.effectAllowed = "move";
                      }}
                      onDragEnd={() => {
                        setDraggingGroupId(null);
                        setGroupDropTargetId(null);
                      }}
                    >
                      <ChevronDown className="h-3.5 w-3.5" />
                      <span className="flex-1 cursor-pointer truncate font-semibold">{group.name}</span>
                      <span className="text-xs font-normal text-muted-foreground/70">{groupTasks.length}</span>
                    </div>
                    {groupTasks.length > 0 && (
                      <div className="space-y-0.5">{groupTasks.map((task) => renderTask(task))}</div>
                    )}
                  </div>
                ))}

                <div className="mb-1" data-testid="project-sidebar-awaiting-section">
                  <div className="group/header flex w-full items-center gap-1.5 px-3 py-1.5 text-sm text-muted-foreground">
                    <button type="button" className="flex items-center">
                      <ChevronDown className="h-3.5 w-3.5" />
                    </button>
                    <span className="flex-1 cursor-pointer font-semibold">
                      {t("sidebar.awaitingInput")}
                    </span>
                    <span className="text-xs font-normal text-muted-foreground/70">
                      {ungroupedAwaiting.length}
                    </span>
                  </div>
                </div>

                <div className="space-y-0.5">
                  {!sidebarReady ? (
                    <p className="px-3 py-2 text-xs text-muted-foreground" aria-busy="true">
                      {locale === "en" ? "Loading\u2026" : "\u52a0\u8f7d\u4e2d\u2026"}
                    </p>
                  ) : ungroupedAwaiting.length === 0 ? (
                    /*
                     * 空态必须分流，否则 UI 在说谎。
                     *
                     * `src/lib/workbench/tasks.ts` 里答完的历史任务必然是
                     * `done: true`；它们不进「等待输入」，只进下方的已完成区。
                     * 旧实现只要「等待输入」为空就打印 `sidebar.noTasks`
                     *（「还没有任务，开始一次分析就会出现在这里。」）—— 而任务
                     * 全在折叠的分隔线后面。用户看到的就是「历史任务全丢了」。
                     *
                     * 所以：有历史任务时说「没有等待你输入的任务，下方有 N 个已完成」；
                     * 真的一个任务都没有时才保留 noTasks（那条文案仍然正确）。
                     */
                    <p className="px-3 py-2 text-xs text-muted-foreground">
                      {doneTasks.length > 0
                        ? t("sidebar.noAwaitingHistory", { count: doneTasks.length })
                        : t("sidebar.noTasks")}
                    </p>
                  ) : (
                    ungroupedAwaiting.map((task) => renderTask(task))
                  )}
                </div>

                {doneTasks.length > 0 && (
                  <div className="transition-colors rounded-md" data-testid="project-sidebar-done-section">
                    <div className="my-2 flex items-center gap-2 px-2">
                      <div className="h-px flex-1 bg-border" />
                      <button
                        type="button"
                        onClick={() => setDoneCollapsed(!doneCollapsedNow)}
                        aria-expanded={!doneCollapsedNow}
                        aria-controls="sidebar-done-tasks"
                        aria-label={locale === "en" ? "Toggle completed tasks" : "折叠已完成任务"}
                        className="flex items-center gap-1 rounded px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
                      >
                        <ChevronDown className={cn("h-3 w-3 transition-transform", doneCollapsedNow && "-rotate-90")} />
                      </button>
                      <div className="h-px flex-1 bg-border" />
                    </div>
                    {!doneCollapsedNow && (
                      <div id="sidebar-done-tasks" className="space-y-0.5">
                        {doneTasks.map((task) => renderTask(task))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <HResizer
          label={t("sidebar.resizeDrive")}
          dragging={drive.active}
          onPointerDown={drive.onPointerDown}
          onKeyDown={drive.onKeyDown}
        />

        {/* 云盘 —— 默认 50% 高度；折叠时回落到标题栏高度 */}
        <div
          className="flex min-h-0 flex-col overflow-hidden"
          style={
            driveCollapsed
              ? { flex: "0 0 auto" }
              : tasksCollapsed
                ? { flex: "1 1 0%" }
                : { height: `${drive.percent}%` }
          }
        >
          <SectionBar
            title={t("sidebar.drive")}
            collapsed={driveCollapsed}
            onToggle={() => setDriveCollapsed((v) => !v)}
            right={
              <>
                {driveTab === "uploads" ? (
                  <IconButton title={t("sidebar.search")}>
                    <Search className="h-3.5 w-3.5" />
                  </IconButton>
                ) : null}
                {variant === "project" && canUsePersonalActions && driveTab === "uploads" && (
                  <button
                    type="button"
                    title={t("common.upload")}
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploading}
                    className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[13px] font-medium transition-colors hover:bg-accent hover:text-accent-foreground disabled:opacity-60"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>{uploading ? "上传中…" : t("common.upload")}</span>
                  </button>
                )}
                <IconButton title={t("sidebar.viewAll")} onClick={() => router.push(driveHref)}>
                  <LayoutGrid className="h-3.5 w-3.5" />
                </IconButton>
              </>
            }
          />

          {!driveCollapsed && (
            <>
              {variant === "project" && (
                <div className="flex shrink-0 items-center gap-1 overflow-x-auto px-2 pt-1.5">
                  <button
                    type="button"
                    onClick={() => { setDriveTab("uploads"); router.push(driveHref); }}
                    className={cn(
                      "inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-xs transition-colors",
                      driveTab === "uploads"
                        ? "bg-input font-medium text-foreground shadow-sm"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    {t("sidebar.uploads")}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setDriveTab("results"); router.push(driveHref + (selectedProjectId ? "&" : "?") + "view=published"); }}
                    {...resultDropProps}
                    className={cn(
                      "inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-xs transition-colors",
                      driveTab === "results"
                        ? "bg-input font-medium text-foreground shadow-sm"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                      resultDropActive && "ring-1 ring-primary",
                    )}
                  >
                    {t("sidebar.publishedResults")}
                    <span
                      aria-hidden="true"
                      className="rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-bold leading-none text-primary-foreground"
                    >
                      {t("common.new")}
                    </span>
                  </button>
                </div>
              )}

              <div
                ref={driveListRef}
                className={cn(
                  "min-h-0 flex-1 overflow-y-auto pb-1",
                  // 结果页签下整块列表都是落点：拖到任意空白处 = 发布，不用瞄准。
                  resultDropActive && driveTab === "results" && "bg-accent/40 ring-1 ring-inset ring-primary",
                )}
                {...(driveTab === "results" ? resultDropProps : {})}
              >
                <div className="pointer-events-none sticky top-0 z-20 h-3 shrink-0 bg-gradient-to-b from-sidebar to-transparent" />
                {uploadError && (
                  <div className="mx-2 mb-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-1.5 text-xs text-rose-600">
                    {uploadError}
                  </div>
                )}
                {uploadNotice && (
                  <div
                    role="status"
                    className="mx-2 mb-1 rounded-md border border-border bg-accent px-2 py-1.5 text-xs text-accent-foreground"
                  >
                    {uploadNotice}
                  </div>
                )}
                <div className="mx-2 space-y-0.5">
                  {driveTab === "results" ? (
                    publications.length === 0 && proposals.length === 0 ? (
                      <p className="px-3 py-2 text-xs text-muted-foreground">
                        {resultsBusy
                          ? locale === "en" ? "Loading…" : "加载中…"
                          : resultsError || t("sidebar.noPublishedResults")}
                      </p>
                    ) : (
                      <div className="space-y-0.5" data-testid="drive-project-results">
                        {publications.map((publication) => (
                          <div
                            key={publication.id}
                            data-testid="drive-publication"
                            className="group/row flex items-center gap-2 rounded px-3 py-1.5 text-[13px] hover:bg-muted/40"
                          >
                            <FileText className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
                            <span className="min-w-0 flex-1 truncate">{publication.name}</span>
                            {publication.version > 1 ? (
                              <span className="flex-shrink-0 rounded bg-muted px-1 text-[10px] text-muted-foreground">
                                v{publication.version}
                              </span>
                            ) : null}
                            <button
                              type="button"
                              title={t("sidebar.unpublishResult")}
                              aria-label={t("sidebar.unpublishResult")}
                              onClick={() => void unpublishResult(publication.id)}
                              className="flex-shrink-0 rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-destructive group-hover/row:opacity-100"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                        {proposals.length > 0 ? (
                          <div className="px-3 pb-1 pt-2 text-[11px] font-medium text-muted-foreground">
                            {t("sidebar.resultProposals")}
                          </div>
                        ) : null}
                        {proposals.map((proposal) => (
                          <div
                            key={proposal.id}
                            data-testid="drive-proposal"
                            className="group/row flex items-center gap-2 rounded px-3 py-1.5 text-[13px] hover:bg-muted/40"
                          >
                            <span className="min-w-0 flex-1 truncate text-muted-foreground">{proposal.name}</span>
                            <button
                              type="button"
                              title={t("sidebar.publishResult")}
                              aria-label={t("sidebar.publishResult")}
                              onClick={() => void actOnProposal(proposal.id, "publish")}
                              className="flex-shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title={t("sidebar.dismissResult")}
                              aria-label={t("sidebar.dismissResult")}
                              onClick={() => void actOnProposal(proposal.id, "dismiss")}
                              className="flex-shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-destructive"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )
                  ) : files.length === 0 ? (
                    <p className="px-3 py-2 text-xs text-muted-foreground">
                      {t("sidebar.noFiles")}
                    </p>
                  ) : (
                    files.map((f) => (
                      <DriveFileRow
                        key={f.id ?? f.name}
                        name={f.name}
                        fileId={f.id}
                        dragPayload={f.relPath?.includes("/out/") ? f.id : undefined}
                        highlighted={Boolean(f.id && f.id === highlightFileId)}
                        time={f.ageLabel || formatRelative(f.createdAt)}
                        active={activePreviewFile === f.name}
                        onPreview={() => {
                          // 云盘栏的小眼睛：有外部处理器时交给它，否则按 Biomni 的深链方式
                          // 客户端导航到文件详情页（右栏预览由 ?previewFile= 驱动）。
                          if (onOpenFile) {
                            onOpenFile(f.name);
                            return;
                          }
                          const params = new URLSearchParams();
                          params.set("drive", "project-drive");
                          if (project?.id && project.id !== "captured") params.set("projectId", project.id);
                          params.set("path", "");
                          params.set("previewFile", f.name);
                          router.push(`/files?${params.toString()}`);
                        }}
                      />
                    ))
                  )}
                </div>
              </div>
            </>
          )}
        </div>
        </div>

                <div
                  onPointerDown={sidebar.onPointerDown}
                  className="absolute bottom-0 right-0 top-0 z-10 hidden w-1 cursor-col-resize hover:bg-primary/20 md:block"
                />
            </div>
          </div>
        </div>
      </div>

      <div className={cn("flex h-screen min-w-0 flex-1 flex-col overflow-hidden bg-background", compactSidebarOnMobile && "pt-14 md:pt-0")}>
        {!isCapturedShell ? (
          <QuotaBanner
            locale={locale}
            className="mx-4 mt-2 shrink-0"
            onUpgrade={openUpgrade}
          />
        ) : null}
        <WorkbenchProjectId.Provider value={selectedProjectId}>
          <ProjectNameContext.Provider value={project?.role && project.id !== "captured" ? projectLabel : undefined}>
            {children}
          </ProjectNameContext.Provider>
        </WorkbenchProjectId.Provider>
      </div>

      <UploadProgressPanel />

      <CommandPalette
        open={cmdkOpen}
        onClose={() => setCmdkOpen(false)}
        tasks={tasks}
        files={files}
        currentProjectId={project?.id}
      />

      {pickerAnchor && (
        <ProjectPicker
          anchor={pickerAnchor}
          current={variant === "picker" ? t("sidebar.selectProject") : (project?.name ?? t("sidebar.quickTask"))}
          currentProjectId={project?.id === "captured" ? undefined : project?.id}
          onClose={() => setPickerAnchor(null)}
        />
      )}

      {projectAnchor && (
        <ProjectMenu
          anchor={projectAnchor}
          onClose={() => setProjectAnchor(null)}
          onRename={() => {
            setProjectDraft(project?.name ?? "");
            setProjectError("");
            setProjectDialog("rename");
            setProjectAnchor(null);
          }}
          onShare={project?.id && project.id !== "captured"
            ? () => {
                setProjectAnchor(null);
                router.push(`/projects/${encodeURIComponent(project.id)}/settings`);
              }
            : undefined}
          onDelete={() => {
            setProjectError("");
            setProjectDialog("delete");
            setProjectAnchor(null);
          }}
        />
      )}

      {accountAnchor && (
        <AccountMenu
          anchor={accountAnchor}
          initials={initials}
          name={profile.name}
          email={profile.email}
          onClose={() => setAccountAnchor(null)}
          onSettings={() => {
            setAccountAnchor(null);
            router.push("/settings");
          }}
          onSignOut={() => {
            setAccountAnchor(null);
            void signOut();
          }}
          onWhatsNew={() => setWhatsNewOpen(true)}
          onUpgrade={() => openUpgrade("settings")}
        />
      )}

      {projectDialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/20 p-4"
          onClick={() => setProjectDialog(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={
              projectDialog === "rename"
                ? t("sidebar.renameProjectTitle")
                : t("sidebar.deleteProjectTitle")
            }
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-lg border bg-popover p-4 text-popover-foreground shadow-lg"
          >
            <h2 className="text-sm font-semibold">
              {projectDialog === "rename"
                ? t("sidebar.renameProjectTitle")
                : t("sidebar.deleteProjectTitle")}
            </h2>
            {projectError && <p role="alert" className="mt-2 text-sm text-destructive">{projectError}</p>}
            {projectDialog === "rename" ? (
              <>
                <label className="mt-3 block text-xs text-muted-foreground" htmlFor="project-name">
                  {t("sidebar.projectName")}
                </label>
                <input
                  id="project-name"
                  autoFocus
                  value={projectDraft}
                  onChange={(e) => setProjectDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void renameProject(projectDraft);
                  }}
                  className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm outline-none focus:ring-1 focus:ring-ring"
                />
              </>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">
                {t("sidebar.deleteProjectHint")}
              </p>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setProjectDialog(null)}
                className="h-8 rounded-md px-3 text-sm transition-colors hover:bg-accent"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                onClick={() =>
                  projectDialog === "rename"
                    ? void renameProject(projectDraft)
                    : void deleteProject()
                }
                className={cn(
                  "h-8 rounded-md px-3 text-sm font-medium transition-colors",
                  projectDialog === "delete"
                    ? "bg-destructive text-white hover:bg-destructive/90"
                    : "bg-primary text-primary-foreground hover:bg-primary/90",
                )}
              >
                {projectDialog === "rename" ? t("common.save") : t("common.delete")}
              </button>
            </div>
          </div>
        </div>
      )}

      {helpAnchor && (
        <HelpMenu
          anchor={helpAnchor}
          onClose={() => setHelpAnchor(null)}
          onReport={() => {
            setHelpAnchor(null);
            setCmdkOpen(false);
            setReportOpen(true);
          }}
          onWhatsNew={() => setWhatsNewOpen(true)}
        />
      )}

      <WhatsNewDialog open={whatsNewOpen} onClose={() => setWhatsNewOpen(false)} />

      {upgradeDialog.open ? (
        <ProUpgradeDialog
          open={upgradeDialog.open}
          onOpenChange={(open) => setUpgradeDialog((prev) => ({ ...prev, open }))}
          entryPoint={upgradeDialog.entryPoint}
        />
      ) : null}

      {(sidebarCollapsed || tasksCollapsed) && !hideSidebar ? (
        isCapturedShell ? (
          <button
            type="button"
            aria-label="通知"
            title="通知"
            className="fixed right-12 top-9 z-30 inline-flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <Bell className="h-[18px] w-[18px]" />
            <span className="absolute right-2.5 top-2 h-1.5 w-1.5 rounded-full bg-[#b7c94a]" />
          </button>
        ) : (
          <div className="fixed right-12 top-9 z-30">
            <OrgChangelogBell />
          </div>
        )
      ) : null}

      {reportOpen && <ReportBugPanel open onClose={() => setReportOpen(false)} />}

      {menu && (
        <TaskMenu
          anchor={menu.anchor}
          task={menu.task}
          onClose={() => setMenu(null)}
          onRename={() => {
            setRenaming(menu.task);
            setMenu(null);
          }}
          onDelete={() => void deleteTask(menu.task)}
          onDuplicate={() => setMenu(null)}
          onMoveToProject={(projectId) => void moveTaskToProject(menu.task, projectId)}
          groups={groups}
          onMoveToGroup={(groupId) => void moveTaskToGroup(menu.task, groupId)}
          onCreateGroup={async (name) => {
            const pid = project?.id;
            if (!pid || pid === "captured") return false;
            const res = await fetch(`/api/projects/${encodeURIComponent(pid)}/groups`, {
              method: "POST",
              headers: { "Content-Type": "application/json", ...authHeaders() },
              body: JSON.stringify({ name }),
            });
            if (!res.ok) return false;
            await loadGroups();
            return true;
          }}
        />
      )}

      {renaming && (
        <RenameDialog
          task={renaming}
          onClose={() => setRenaming(null)}
          onDone={(title) => renameTask(renaming, title)}
        />
      )}
    </div>
  );
}
