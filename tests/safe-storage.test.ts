/**
 * 存储被禁用时不许把页面炸掉。
 *
 * 触发条件不是「`getItem` 返回 null」，而是**访问 `window.localStorage` 这个属性本身**
 * 就抛 `SecurityError`（隐私模式、第三方 cookie 被拦、企业策略、部分 WebView）。
 *
 * 证据：nightly `agent-guards` 在 main 上从 2026-11-26 起一直红在
 * `tests/clarification-message-order.test.tsx` 的
 * 「blocked local storage does not crash the conversation on mount」——
 * 栈顶是 `authHeaders()` → `client-auth.ts:6` → `SessionShareDialog` 的挂载 effect。
 * 也就是「禁了存储的用户打开工作台直接白屏」，而这张表此前只报 covered。
 *
 * 这里同时钉两件事：
 *   1. 行为：读失败等价于「没有这个键」，写/删失败静默，配不上就下次重登；
 *   2. 结构：三条**崩溃路径**（鉴权头、工作台主壳、顶栏登录态）不得再直接摸 localStorage，
 *      否则下一个人顺手加一行又会把这整类问题带回来。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

type Globals = { window?: unknown; localStorage?: unknown };

function withStorage(getter: () => unknown, run: () => void) {
  const g = globalThis as unknown as Globals;
  const hadWindow = "window" in g;
  const prevWindow = g.window;
  g.window = g;
  Object.defineProperty(g, "localStorage", { configurable: true, get: getter });
  try {
    run();
  } finally {
    if (hadWindow) g.window = prevWindow;
    else delete g.window;
    // 复原成「没有 localStorage」，避免影响同进程里的其它测试
    delete (g as Record<string, unknown>).localStorage;
  }
}

test("storage 访问抛错时：读返回 null，写/删不抛", async () => {
  const { readLocal, writeLocal, removeLocal, lastStorageError } = await import("../src/lib/safe-storage");
  withStorage(
    () => {
      throw new Error("storage denied");
    },
    () => {
      assert.equal(readLocal("k"), null);
      assert.doesNotThrow(() => writeLocal("k", "v"));
      assert.doesNotThrow(() => removeLocal("k"));
      assert.ok(lastStorageError() instanceof Error, "错误应被记录供诊断");
    },
  );
});

test("storage 正常时：读写删按原语义工作，不存在的键是 null 而不是空串", async () => {
  const { readLocal, writeLocal, removeLocal } = await import("../src/lib/safe-storage");
  const map = new Map<string, string>();
  withStorage(
    () => ({
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
      removeItem: (key: string) => void map.delete(key),
    }),
    () => {
      // 「没有这个键」必须与「写了个空串」可分：调用点有 `!== null` 的判定
      assert.equal(readLocal("missing"), null);
      writeLocal("k", "");
      assert.equal(readLocal("k"), "");
      writeLocal("k", "v");
      assert.equal(readLocal("k"), "v");
      removeLocal("k");
      assert.equal(readLocal("k"), null);
    },
  );
});

test("没有 window（服务端）时不触碰存储", async () => {
  const { readLocal } = await import("../src/lib/safe-storage");
  const g = globalThis as unknown as Globals;
  const hadWindow = "window" in g;
  const prevWindow = g.window;
  delete g.window;
  try {
    assert.equal(readLocal("k"), null);
  } finally {
    if (hadWindow) g.window = prevWindow;
  }
});

test("authHeaders：存储被禁用时返回空头而不是抛（禁存储用户不该白屏）", async () => {
  const { authHeaders, fileAuthQuery } = await import("../src/lib/client-auth");
  withStorage(
    () => {
      throw new Error("storage denied");
    },
    () => {
      let headers: HeadersInit | undefined;
      assert.doesNotThrow(() => {
        headers = authHeaders();
      });
      assert.deepEqual(headers, {});
      assert.equal(fileAuthQuery(), "");
    },
  );
});

test("authHeaders：有 token 时仍按原样给三份凭据", async () => {
  const { authHeaders } = await import("../src/lib/client-auth");
  const map = new Map<string, string>([
    ["zs_userId", "u1"],
    ["zs_token", "t1"],
  ]);
  withStorage(
    () => ({
      getItem: (key: string) => map.get(key) ?? null,
      setItem: () => {},
      removeItem: () => {},
    }),
    () => {
      assert.deepEqual(authHeaders(), {
        "X-User-Id": "u1",
        "X-Auth-Token": "t1",
        Authorization: "Bearer t1",
      });
    },
  );
});

test("结构契约：三条崩溃路径不得再直接摸 localStorage", () => {
  const paths = [
    "src/lib/client-auth.ts",
    "src/components/workbench/biomni/shell.tsx",
    "src/components/layout/auth-nav.tsx",
  ];
  for (const path of paths) {
    const source = readFileSync(join(process.cwd(), path), "utf8");
    assert.ok(
      !/localStorage\.(getItem|setItem|removeItem)/.test(source),
      `${path} 又直接访问 localStorage 了：改走 @/lib/safe-storage`,
    );
  }
});
