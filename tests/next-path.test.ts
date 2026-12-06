/**
 * C2（方案 T2）—— 登录深链：`next` 的共享白名单与地址构造。
 *
 * 缺陷：401 分支只 `router.replace("/login")`，登录页拿到的 `next` 是 null →
 * 一律落 `/new`，用户正在看的 `/workbench/t/<id>` 深链在重新登录后丢失。
 * 同时 `safeNextPath` 在仓库里被复制了 3 份（login-panel ×1、password 页 ×1），
 * 任何一份放松都是开放重定向。
 *
 * 本文件按方案定点测 `src/lib/auth/next-path.ts`：
 *   - `safeNextPath` 拒绝矩阵（协议相对、绝对 URL、伪协议、登录页自身、API/登出、
 *     超长），放行站内深链（含 query / hash）；
 *   - `loginHref` 的 `encodeURIComponent` 形态；
 *   - **不做二次解码**：`%2F%2Fevil.com` 不得被解成 `//evil.com` 放行；
 *   - `currentPathNext` / `currentLoginHref` 的 SSR 边界（无 window → null / 纯 /login）；
 *   - 源码契约：`router.replace("/login")` 在 `src` 下只剩 signOut 一处。
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { JSDOM } from "jsdom";

const repoRoot = process.cwd();
const NEXT_MODULE = "src/lib/auth/next-path.ts";

/** 方案 §2.2.1 的 `NEXT_MAX_LENGTH`。 */
const NEXT_MAX_LENGTH = 512;

type NextPathModule = typeof import("../src/lib/auth/next-path");

/** 模块缺失时给出一条能直接照做的失败信息，而不是 `Cannot find module`。 */
async function loadNextPath(): Promise<NextPathModule | null> {
  try {
    return (await import("../src/lib/auth/next-path")) as NextPathModule;
  } catch {
    return null;
  }
}

function requireModule(mod: NextPathModule | null): NextPathModule {
  assert.ok(
    mod,
    `缺少共享模块 ${NEXT_MODULE}（方案 §2.2.1）。它必须导出 safeNextPath / loginHref / currentPathNext / currentLoginHref，` +
      "并同时被 login-panel、login/password、BiomniShell(401)、FilesView(401) 使用。",
  );
  return mod;
}

/** 递归收集 `src` 下的源码文件（契约测试用）。 */
function sourceFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(join(repoRoot, dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === ".next") continue;
      sourceFiles(rel, acc);
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      acc.push(rel);
    }
  }
  return acc;
}

/** `路径:行号` 形式的匹配列表，失败信息可以直接贴进 bug report。 */
function findInSources(pattern: RegExp): string[] {
  const hits: string[] = [];
  for (const rel of sourceFiles("src")) {
    const lines = readFileSync(join(repoRoot, rel), "utf8").split("\n");
    lines.forEach((line, index) => {
      if (pattern.test(line)) hits.push(`${rel}:${index + 1}: ${line.trim()}`);
    });
  }
  return hits;
}

describe("C2 safeNextPath：拒绝矩阵", () => {
  it("站外地址与伪协议一律返回 null", async () => {
    const { safeNextPath } = requireModule(await loadNextPath());
    const rejected = [
      "https://evil.com",
      "http://evil.com/x",
      "//evil.com", // 协议相对：浏览器会当成 //evil.com
      "/\\evil.com", // 反斜杠会被浏览器归一成 //
      "javascript:alert(1)",
      "JavaScript:alert(1)",
      "data:text/html;base64,PHNjcmlwdD4=",
      "evil.com",
      "",
      null,
      undefined,
    ];
    for (const raw of rejected) {
      assert.equal(safeNextPath(raw as string | null | undefined), null, `next=${JSON.stringify(raw)} 必须被拒绝`);
    }
  });

  it("登录页自身、API 与登出路径不放行（防死循环与无意义回跳）", async () => {
    const { safeNextPath } = requireModule(await loadNextPath());
    for (const raw of ["/login", "/login?next=/x", "/login/password", "/api/conversations", "/logout"]) {
      assert.equal(safeNextPath(raw), null, `next=${raw} 不得作为回跳目标（会转圈或落到接口）`);
    }
  });

  it("超长 next 被拒绝（≥513 字符），512 仍是合法边界", async () => {
    const { safeNextPath } = requireModule(await loadNextPath());
    const atLimit = "/" + "a".repeat(NEXT_MAX_LENGTH - 1);
    const overLimit = "/" + "a".repeat(NEXT_MAX_LENGTH);
    assert.equal(atLimit.length, NEXT_MAX_LENGTH);
    assert.equal(safeNextPath(atLimit), atLimit, `${NEXT_MAX_LENGTH} 字符是合法边界内，必须放行`);
    assert.equal(safeNextPath(overLimit), null, `${NEXT_MAX_LENGTH + 1} 字符必须拒绝（超长 next 是 header/日志注入面）`);
  });

  it("站内深链放行，query / hash 原样保留", async () => {
    const { safeNextPath } = requireModule(await loadNextPath());
    const allowed = [
      "/workbench/t/cmxb8e9v60pvs12dq1bgfm7ob",
      "/workbench/t/cmxb8e9v60pvs12dq1bgfm7ob?projectId=p1",
      "/files?projectId=p1#top",
      "/new",
    ];
    for (const raw of allowed) {
      assert.equal(safeNextPath(raw), raw, `站内深链 ${raw} 必须原样放行`);
    }
  });

  it("不做二次解码：已编码的 %2F%2Fevil.com 不得被解成 //evil.com", async () => {
    const mod = requireModule(await loadNextPath());
    // 任何一次「先 decodeURIComponent 再校验」的误用都会把开放重定向重新打开。
    for (const raw of ["%2F%2Fevil.com", "%2Fworkbench%2Ft%2Fabc", "https%3A%2F%2Fevil.com"]) {
      assert.equal(mod.safeNextPath(raw), null, `next=${raw} 是编码后的值，必须以原文判定为「不以 / 开头」并拒绝`);
      assert.equal(mod.loginHref(raw), "/login", `编码过的站外 next 不得被塞进登录地址：${raw}`);
    }
  });
});

describe("C2 loginHref：编码形态", () => {
  it("无 next 时退化为纯 /login", async () => {
    const { loginHref } = requireModule(await loadNextPath());
    assert.equal(loginHref(), "/login");
    assert.equal(loginHref(null), "/login");
    assert.equal(loginHref("//evil.com"), "/login", "站外 next 不得出现在地址里");
    assert.equal(loginHref("/login?next=/x"), "/login", "回跳登录页自身会转圈");
  });

  it("站内深链走 encodeURIComponent（/login?next=%2F...）", async () => {
    const { loginHref } = requireModule(await loadNextPath());
    const target = "/workbench/t/cmxb8e9v60pvs12dq1bgfm7ob";
    assert.equal(loginHref(target), "/login?next=" + encodeURIComponent(target));
    assert.equal(loginHref(target), "/login?next=%2Fworkbench%2Ft%2Fcmxb8e9v60pvs12dq1bgfm7ob");
    // query 与 hash 必须一起带回：项目上下文与锚点不该丢。
    const deep = "/files?projectId=p1#top";
    assert.equal(loginHref(deep), "/login?next=" + encodeURIComponent(deep));
    assert.equal(new URL(loginHref(deep), "http://localhost").searchParams.get("next"), deep, "next 解码后必须等于原深链");
  });

  it("签名冻结为 loginHref(pathname, search?, hash?)：三段拼接后统一编码", async () => {
    const { loginHref } = requireModule(await loadNextPath());
    // 真实调用点是 useSearchParams().toString()（无前导 "?"）与 location.hash（带 "#"）。
    const href = loginHref("/workbench/t/abc", "projectId=p1", "#outputs");
    const next = new URL(href, "http://localhost").searchParams.get("next");
    assert.equal(
      next,
      "/workbench/t/abc?projectId=p1#outputs",
      `pathname + search + hash 必须拼成一条站内深链再编码；实际 next=${JSON.stringify(next)}（href=${href}）`,
    );

    // 调用方若把前导 "?" 一起传进来，也不许拼出 "??"。
    const withMark = loginHref("/workbench/t/abc", "?projectId=p1", "#outputs");
    const markedNext = new URL(withMark, "http://localhost").searchParams.get("next");
    assert.equal(
      markedNext,
      "/workbench/t/abc?projectId=p1#outputs",
      `带前导 "?" 的 search 也必须归一成同一条深链，不得出现 "??"（实际 ${JSON.stringify(markedNext)}）`,
    );
  });

  it("同一输入两次调用结果一致（幂等，避免 401 重试时地址抖动）", async () => {
    const { loginHref } = requireModule(await loadNextPath());
    const target = "/workbench/t/abc?tab=files";
    assert.equal(loginHref(target), loginHref(target));
  });
});

describe("C2 当前页深链（SSR 边界 + 浏览器环境）", () => {
  it("没有 window 时不抛错：currentPathNext() → null，currentLoginHref() → /login", async () => {
    const mod = requireModule(await loadNextPath());
    const previous = (globalThis as Record<string, unknown>).window;
    delete (globalThis as Record<string, unknown>).window;
    try {
      // 服务端/prebuild 会求值这些模块：顶层摸 window 就是构建失败。
      assert.equal(mod.currentPathNext(), null, "SSR 下当前页不可知，必须返回 null");
      assert.equal(mod.currentLoginHref(), "/login", "SSR 下只能给纯 /login");
    } finally {
      if (previous !== undefined) (globalThis as Record<string, unknown>).window = previous;
    }
  });

  it("浏览器里带出 pathname + search + hash", async () => {
    const mod = requireModule(await loadNextPath());
    const dom = new JSDOM("<!doctype html><html><body></body></html>", {
      url: "http://localhost/workbench/t/conv-42?projectId=p1#outputs",
    });
    const previous = (globalThis as Record<string, unknown>).window;
    (globalThis as Record<string, unknown>).window = dom.window;
    try {
      const current = mod.currentPathNext();
      assert.ok(current, "浏览器环境下必须能取到当前深链");
      assert.equal(current, "/workbench/t/conv-42?projectId=p1#outputs");
      assert.equal(
        mod.currentLoginHref(),
        "/login?next=" + encodeURIComponent("/workbench/t/conv-42?projectId=p1#outputs"),
        "401 出口必须把整段深链带进 next（方案 §2.2.2 调用点）",
      );
    } finally {
      if (previous === undefined) delete (globalThis as Record<string, unknown>).window;
      else (globalThis as Record<string, unknown>).window = previous;
      dom.window.close();
    }
  });
});

describe("C2 登录页：读 next 与登录后回跳", () => {
  it("读地址栏 next 的导出走同一套白名单（合法深链放行、站外丢弃、无 next 返回 null）", async () => {
    const mod = requireModule(await loadNextPath());
    const readNext = (mod as unknown as { nextFromLocation?: () => string | null }).nextFromLocation;
    assert.equal(
      typeof readNext,
      "function",
      "登录页需要一个「读地址栏 ?next= 并复用 safeNextPath 白名单」的导出（当前实现为 nextFromLocation）。" +
        "缺了它，login-panel 与 login/password 只能各自复制一份白名单 —— 正是本次要消灭的 3 份重复口径。",
    );
    const cases: Array<[string, string | null]> = [
      ["http://localhost/login?next=%2Fworkbench%2Ft%2Fconv-42", "/workbench/t/conv-42"],
      ["http://localhost/login?next=" + encodeURIComponent("/files?projectId=p1#top"), "/files?projectId=p1#top"],
      ["http://localhost/login?next=%2F%2Fevil.com", null],
      ["http://localhost/login?next=" + encodeURIComponent("https://evil.com"), null],
      ["http://localhost/login", null],
    ];
    for (const [url, expected] of cases) {
      const dom = new JSDOM("<!doctype html><html><body></body></html>", { url });
      const globalsRef = globalThis as Record<string, unknown>;
      const previousWindow = globalsRef.window;
      const previousDocument = globalsRef.document;
      globalsRef.window = dom.window;
      globalsRef.document = dom.window.document;
      try {
        assert.equal(readNext!(), expected, `地址 ${url} 的 next 必须解析为 ${JSON.stringify(expected)}`);
      } finally {
        globalsRef.window = previousWindow;
        globalsRef.document = previousDocument;
        dom.window.close();
      }
    }
  });

  it("两个登录页都复用共享读取函数：优先回跳 next，没有才去 /new", () => {
    for (const file of ["src/components/auth/login-panel.tsx", "src/app/login/password/page.tsx"]) {
      const source = readFileSync(join(repoRoot, file), "utf8");
      assert.doesNotMatch(source, /function\s+safeNextPath\s*\(/, `${file} 不得再保留本地 safeNextPath 副本`);
      assert.match(
        source,
        /const next = (?:nextFromLocation|safeNextPath)\(\)/,
        `${file} 必须通过共享模块读 next（不得自行解析 location.search）`,
      );
      assert.match(source, /if \(next\) router\.replace\(next\);/, `${file} 有合法 next 时必须优先回跳它`);
      assert.match(source, /router\.replace\("\/new"\)/, `${file} 没有 next 时回落 /new`);
    }
  });
});

describe("C2 源码契约：唯一出口与唯一实现", () => {
  it('router.replace("/login") 在 src 下只剩 signOut 一处', () => {
    const hits = findInSources(/router\.replace\(\s*"\/login"\s*\)/);
    assert.equal(
      hits.length,
      1,
      `登出之外不该再有裸 /login 跳转（每多一处就多丢一个深链）。实际命中：\n${hits.join("\n") || "(无)"}`,
    );
    assert.match(hits[0], /BiomniShell\.tsx/, `唯一允许保留的是 signOut（BiomniShell.tsx:938 附近），实际：${hits[0]}`);
  });

  it("401 分支统一走 currentLoginHref（工作台侧栏与云盘两处）", () => {
    for (const file of ["src/components/workbench/biomni/BiomniShell.tsx", "src/components/workbench/biomni/FilesView.tsx"]) {
      const source = readFileSync(join(repoRoot, file), "utf8");
      assert.match(source, /currentLoginHref\s*\(/, `${file} 的 401 兜底必须调 currentLoginHref()，否则 deep-link 丢失`);
      assert.doesNotMatch(
        source,
        /if\s*\(\s*meRes\.status\s*===\s*401\s*\)\s*\{[\s\S]{0,120}?router\.replace\(\s*"\/login"\s*\)/,
        `${file} 的 401 分支不得退回裸 /login`,
      );
    }
  });

  it("safeNextPath 的定义全仓只剩一份（消除 3 处重复口径）", () => {
    const definitions = findInSources(/function\s+safeNextPath\s*\(/);
    assert.equal(definitions.length, 1, `safeNextPath 必须只有一份定义（方案 §2.2.2）。实际：\n${definitions.join("\n") || "(无)"}`);
    assert.match(definitions[0], new RegExp(NEXT_MODULE.replace(".", "\\.")), `唯一定义必须在 ${NEXT_MODULE}，实际：${definitions[0]}`);
  });
});
