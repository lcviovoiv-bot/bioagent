/**
 * D1 回归锁：技能详情路由不允许再挂「路由级 loading.tsx」当首屏兜底。
 *
 * 背景（证据见 docs/biomni-parity/D1-ROOTCAUSE.md）：
 * `/skills/[id]` 一旦有 `loading.tsx`，Next 就把整页包进一个流式 Suspense 边界，
 * 于是首屏 HTML 变成：
 *   1. 兜底 `main[data-testid=skill-loading]`（「正在加载技能…」）；
 *   2. 正文塞进 `<div hidden id="S:1">`；
 *   3. 正文是否可见，取决于响应**最后两个内联脚本** `$RS("S:1","P:1")` + `$RC("B:0","S:0")`。
 * 只要这两个尾部脚本没到达/没执行（网关缓冲截断、HTML 后处理、hydration 失败、JS 关闭），
 * 就存在「只剩加载态」的失效面——这**不是**产线常态（2026-11-23 复核：99/101 个 slug 正常），
 * 而是这个结构一旦被打破就会退化成永久加载态。
 * 更彻底的是 `notFound()` / `permanentRedirect()` 分支：正文根本不存在，响应是
 * HTTP 200 + 纯兜底壳（修复前实测 200，没有 404/308），只能靠客户端 JS 兜回来；
 * 删掉 loading.tsx 后这两条恢复真实 404 / 308。
 *
 * 所以这条路由的契约是：**首屏正文必须在 HTML 里，不能依赖边界激活脚本**。
 * 本用例把契约钉住，避免以后有人为了「导航时有个骨架」又把 loading.tsx 加回来。
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const ROUTE_DIR = path.join(process.cwd(), "src/app/skills/[id]");
const SKILLS_DIR = path.join(process.cwd(), "src/app/skills");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

describe("D1 技能详情路由不得依赖 Suspense 边界兜底", () => {
  it("路由目录没有 loading.tsx", () => {
    assert.equal(
      existsSync(path.join(ROUTE_DIR, "loading.tsx")),
      false,
      "src/app/skills/[id]/loading.tsx 会把正文推到 <div hidden id=\"S:1\"> 里，" +
        "首屏只剩「正在加载技能…」，且让 notFound()/permanentRedirect() 退化成 HTTP 200 空壳",
    );
  });

  it("src/app/skills 下没有文件再把 SkillLoading 当兜底导出", () => {
    const offenders = walk(SKILLS_DIR).filter((file) =>
      /SkillLoading/.test(readFileSync(file, "utf8")),
    );
    assert.deepEqual(
      offenders.map((file) => path.relative(process.cwd(), file)),
      [],
      "技能路由不应再把客户端 i18n 的 SkillLoading 当 loading 兜底",
    );
  });

  it("page.tsx 仍由服务端决定 404 / 308 并直接传正文", () => {
    const src = readFileSync(path.join(ROUTE_DIR, "page.tsx"), "utf8");
    assert.match(src, /notFound\(\)/, "未知 slug 必须走 notFound()");
    assert.match(src, /permanentRedirect\(/, "旧别名必须走 permanentRedirect()");
    assert.match(
      src,
      /<SkillDetailView[\s\S]*?markdown=\{adapted\.markdown\}/,
      "正文必须由服务端作为 props 传入，不能等客户端再取",
    );
  });
});
