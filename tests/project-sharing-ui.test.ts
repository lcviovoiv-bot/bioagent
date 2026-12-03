/**
 * 项目分享面的接线契约（对齐上游 `Share project` 弹窗）。
 *
 * 上游的分享面有两条硬约束，落到我方 UI 上必须还能看出来：
 *   1. 数据只来自 `projects/{id}/members` + `projects/{id}/workspace-access`，
 *      没有第三个自定义端点；
 *   2. 工作区没开分享时接口 403 `sharing_disabled_for_workspace`，面板整块不渲染，
 *      不是渲染完再报错。
 *
 * 这里锁的是「页面 ↔ 端点 ↔ 文案」的对应关系。真正的权限判定在
 * `tests/project-access.test.ts`（真库跑 lib），本文件不重复造数据。
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const PAGE = "src/app/projects/[id]/settings/page.tsx";
const VIEW = "src/components/workbench/biomni/ProjectSharingView.tsx";
const TASKS = "src/components/workbench/biomni/ProjectTasksView.tsx";

const read = (path: string) => readFileSync(path, "utf8");

describe("项目分享面", () => {
  it("页面挂在工作台外壳里，项目 id 从路由参数来", () => {
    assert.equal(existsSync(PAGE), true);
    const page = read(PAGE);
    assert.doesNotMatch(page, /"use client"/, "页面是服务端组件，交互放到 View 里");
    const shell = page.match(/<BioAgentShell\b[^>]*>/)?.[0] ?? "";
    assert.match(shell, /activeRail="projects"/);
    assert.match(shell, /selectedProjectId=\{id\}/);
    assert.match(page, /ProjectSharingView projectId=\{id\}/);
    assert.match(page, /params: Promise<\{ id: string \}>/);
    assert.match(page, /robots: \{ index: false, follow: false \}/);
  });

  it("只用上游那两条端点，路径都做了 encode", () => {
    const view = read(VIEW);
    assert.match(view, /"use client"/);
    for (const suffix of ["", "/members", "/workspace-access"]) {
      assert.ok(
        view.includes("`/api/projects/${encodeURIComponent(projectId)}" + suffix + "`"),
        `缺少端点 ${suffix || "（项目详情）"}`,
      );
    }
    // 删成员是子路径，单独断言。
    assert.match(view, /\/members\/\$\{encodeURIComponent\(userId\)\}/);
    // 端点形状只有这四个，没有第五个自定义分享端点。
    const shapes = new Set(
      [...view.matchAll(/\/api\/projects[^`]*/g)].map((match) => match[0].replace(/\$\{[^}]*\}/g, ":id")),
    );
    assert.deepEqual([...shapes].sort(), [
      "/api/projects/:id",
      "/api/projects/:id/members",
      "/api/projects/:id/members/:id",
      "/api/projects/:id/workspace-access",
    ]);
  });

  it("三档可见性与上游同值同名，403 时整块不渲染", () => {
    const view = read(VIEW);
    assert.match(view, /\{ value: "", labelEn: "Only people invited"/);
    assert.match(view, /value: "viewer", labelEn: "Everyone Viewer"/);
    assert.match(view, /value: "editor", labelEn: "Everyone Editor"/);
    assert.match(view, /status === 403/);
    assert.match(view, /setDisabled\(true\)/);
    assert.match(view, /Project sharing is not enabled for this workspace\./);
    // 清空档走 DELETE（上游同义：回到 Only people invited），不是 PUT 空串。
    assert.match(view, /method: "DELETE"/);
  });

  it("归属人可任免管理员，项目管理员可管理普通成员，其他成员只读", () => {
    const view = read(VIEW);
    assert.match(view, /canManageMembers = role === "owner" \|\| role === "admin";/);
    assert.match(view, /canManageMembers && \(role === "owner" \|\| member\.role !== "admin"\)/);
    assert.match(view, /role === "owner" && <option value="admin">/);
    assert.match(view, /disabled=\{!workspace\?\.canManageAccess \|\| restricted/);
    assert.match(view, /onlyAdminsCanShareProjectsWithWorkspace/);
  });

  it("任务页有入口，指向同一个地址", () => {
    const tasks = read(TASKS);
    assert.match(tasks, /`\/projects\/\$\{encodeURIComponent\(projectId\)\}\/settings`/);
    assert.match(tasks, /projectId !== "captured"/, "回放视图没有真实项目 id，不能给分享入口");
  });

  it("侧栏项目菜单与任务页指向同一个地址", () => {
    const overlays = read("src/components/workbench/biomni/overlays.tsx");
    assert.match(overlays, /t\("sidebar\.shareProject"\)/);
    const shell = read("src/components/workbench/biomni/BiomniShell.tsx");
    assert.match(shell, /router\.push\(`\/projects\/\$\{encodeURIComponent\(project\.id\)\}\/settings`\)/);
    assert.match(shell, /project\.id !== "captured"/, "回放项目没有真实 id，菜单里不给分享项");
  });
});
