/**
 * 结构列渲染器（RDKit 同步引擎）的单元测试。
 *
 * 本文件分三层：
 *   1. 注入假引擎，锁住 `*` 透传（#780 起不再短路）、非法输入、抛错、慢渲染诊断、坐标补齐、
 *      资源释放，以及 `ensureStructureRenderer` 的并发去重；
 *   2. 就绪通知：注入前表格出原文，注入后同一份数据出 SVG；订阅者收到信号；
 *   3. 真跑一次 RDKit WASM（Node 下可加载就断言 `<svg`，加载不了就 skip 并
 *      打印原因，绝不假绿）。
 *
 * 现有 `tests/chem-structure-columns.test.ts` 是契约测试，本文件不改它的断言。
 */
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  createStructureRenderer,
  ensureStructureRenderer,
  getStructureRendererStats,
  resetStructureRenderer,
  type StructureMoleculeHandle,
  type StructureRenderEngine,
  type StructureRendererStats,
} from "../src/lib/chem/rdkit-renderer";
import {
  getStructureRendererSnapshot,
  hasStructureRenderer,
  resolveStructureCell,
  setStructureRenderer,
  subscribeStructureRenderer,
} from "../src/lib/chem/render";
import { StructureTable } from "../src/components/workbench/biomni/StructureTable";

const SIZE = { width: 160, height: 120 };

function emptyStats(): StructureRendererStats {
  return {
    ready: false,
    initAttempts: 0,
    initFailures: 0,
    renders: 0,
    failures: 0,
    invalid: 0,
    lastRenderMs: 0,
    maxRenderMs: 0,
    slowRenders: 0,
    lastError: null,
  };
}

function handle(
  svg: string,
  overrides: Partial<StructureMoleculeHandle> = {},
): { h: StructureMoleculeHandle; state: { disposed: number; coords: number } } {
  const state = { disposed: 0, coords: 0 };
  const h: StructureMoleculeHandle = {
    isValid: () => true,
    atomCount: () => 3,
    has2dCoords: () => true,
    ensure2dCoords: () => {
      state.coords += 1;
    },
    toSvg: () => svg,
    dispose: () => {
      state.disposed += 1;
    },
    ...overrides,
  };
  return { h, state };
}

function engineOf(load: (smiles: string) => StructureMoleculeHandle | null): {
  engine: StructureRenderEngine;
  calls: string[];
} {
  const calls: string[] = [];
  return {
    engine: {
      load(smiles) {
        calls.push(smiles);
        return load(smiles);
      },
    },
    calls,
  };
}

beforeEach(() => {
  resetStructureRenderer();
});

describe("createStructureRenderer", () => {
  it("renders an svg and disposes the molecule", () => {
    const { h: mol, state } = handle("<svg data-test='x'></svg>");
    const { engine } = engineOf(() => mol);
    const render = createStructureRenderer(engine);

    assert.equal(render("CCO", SIZE), "<svg data-test='x'></svg>");
    assert.equal(state.disposed, 1, "mol.delete() must run");
  });

  it("passes Markush '*' through to the engine instead of short-circuiting", () => {
    const { engine, calls } = engineOf(() => handle("<svg/>").h);
    const stats = emptyStats();
    const render = createStructureRenderer(engine, { stats });

    // #780 起不再在这里短路 `*`：RDKit 把 `*` 当合法 dummy atom 照画，上游也不拦
    // （rdkit-renderer.ts:145-147）；真的画不出来时才由 render.ts 记 `unsupported`
    // （render.ts:138-139，契约见 tests/chem-render-contract.test.ts:175-199）。
    assert.equal(render("  *c1ccccc1 ", SIZE), "<svg/>");
    assert.equal(render("C*", SIZE), "<svg/>");
    assert.deepEqual(calls, ["*c1ccccc1", "C*"], "engine receives the trimmed source");
    assert.equal(stats.renders, 2);
  });

  it("returns null for an unparsable smiles and counts it", () => {
    const { engine } = engineOf(() => null);
    const stats = emptyStats();
    const render = createStructureRenderer(engine, { stats });

    assert.equal(render("not-a-molecule", SIZE), null);
    assert.equal(stats.invalid, 1);
  });

  it("returns null for invalid / empty molecules", () => {
    const stats = emptyStats();
    const invalid = createStructureRenderer(
      engineOf(() => handle("<svg/>", { isValid: () => false }).h).engine,
      { stats },
    );
    assert.equal(invalid("C1", SIZE), null);

    const empty = createStructureRenderer(
      engineOf(() => handle("<svg/>", { atomCount: () => 0 }).h).engine,
      { stats },
    );
    assert.equal(empty("C1", SIZE), null);
    assert.equal(stats.invalid, 2);
  });

  it("treats blank svg as invalid", () => {
    const stats = emptyStats();
    const render = createStructureRenderer(engineOf(() => handle("   ").h).engine, { stats });

    assert.equal(render("CCO", SIZE), null);
    assert.equal(stats.invalid, 1);
  });

  it("captures engine exceptions instead of throwing into React", () => {
    const stats = emptyStats();
    const render = createStructureRenderer(
      engineOf(() => {
        throw new Error("wasm exploded");
      }).engine,
      { stats },
    );

    assert.equal(render("CCO", SIZE), null);
    assert.equal(stats.failures, 1);
    assert.match(String(stats.lastError), /wasm exploded/);
  });

  it("records slow renders without discarding the result", () => {
    let clock = 0;
    const stats = emptyStats();
    const render = createStructureRenderer(engineOf(() => handle("<svg/>").h).engine, {
      stats,
      slowMs: 50,
      // 第一次读开始时间，第二次读结束时间：模拟 120ms 的同步调用。
      now: () => {
        const value = clock;
        clock += 120;
        return value;
      },
    });

    // 同步 WASM 无法抢占，所以结果照常返回，只把耗时记进诊断。
    assert.equal(render("CCO", SIZE), "<svg/>");
    assert.equal(stats.renders, 1);
    assert.equal(stats.lastRenderMs, 120);
    assert.equal(stats.maxRenderMs, 120);
    assert.equal(stats.slowRenders, 1);
  });

  it("builds 2D coordinates when the molecule has none", () => {
    const { h: mol, state } = handle("<svg/>", { has2dCoords: () => false });
    const render = createStructureRenderer(engineOf(() => mol).engine);

    assert.equal(render("CCO", SIZE), "<svg/>");
    assert.equal(state.coords, 1);
  });

  it("passes the requested cell size to the engine", () => {
    let seen: { width: number; height: number } | null = null;
    const { h: mol } = handle("<svg/>", {
      toSvg: (width, height) => {
        seen = { width, height };
        return "<svg/>";
      },
    });
    createStructureRenderer(engineOf(() => mol).engine)("CCO", { width: 240, height: 180 });
    assert.deepEqual(seen, { width: 240, height: 180 });
  });
});

function fakeRdkitModule(
  svg: string,
  unrenderable: (input: string) => boolean = (input) => input.includes("bad"),
): {
  get_mol(input: string): {
    is_valid(): boolean;
    get_num_atoms(): number;
    has_coords(): number;
    set_new_coords(): void;
    get_svg_with_highlights(details: string): string;
    delete(): void;
  } | null;
} {
  return {
    get_mol(input) {
      if (unrenderable(input)) return null;
      return {
        is_valid() {
          return true;
        },
        get_num_atoms() {
          return 2;
        },
        has_coords() {
          return 2;
        },
        set_new_coords() {},
        get_svg_with_highlights() {
          return svg;
        },
        delete() {},
      };
    },
  };
}

describe("ensureStructureRenderer", () => {
  it("initializes once under concurrent calls and injects a working renderer", async () => {
    let calls = 0;
    let release: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const factory = async () => {
      calls += 1;
      await gate;
      return fakeRdkitModule('<svg id="fake"></svg>');
    };

    const first = ensureStructureRenderer(factory);
    const second = ensureStructureRenderer(factory);
    assert.equal(first, second, "concurrent callers must share one init promise");
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(calls, 1, "the factory must run exactly once");

    release?.();
    const [a, b] = await Promise.all([first, second]);
    assert.equal(a, true);
    assert.equal(b, true);
    assert.equal(calls, 1, "a resolved init must not run again");
    assert.equal(hasStructureRenderer(), true);

    assert.deepEqual(resolveStructureCell("c1ccccc1", SIZE), {
      kind: "svg",
      svg: '<svg id="fake"></svg>',
    });
  });

  it("stays in the degraded state when init fails, and can retry", async () => {
    const failed = await ensureStructureRenderer(async () => {
      throw new Error("chunk load failed");
    });

    assert.equal(failed, false);
    assert.equal(hasStructureRenderer(), false);
    assert.equal(getStructureRendererStats().initFailures, 1);
    assert.deepEqual(resolveStructureCell("c1ccccc1", SIZE), {
      kind: "text",
      text: "c1ccccc1",
      reason: "no_renderer",
    });

    const retried = await ensureStructureRenderer(async () => fakeRdkitModule("<svg/>"));
    assert.equal(retried, true);
    assert.equal(hasStructureRenderer(), true);
  });

  it("separates unsupported '*' from genuinely invalid SMILES", async () => {
    // 引擎画不出 `*` 时记 unsupported：R 基是合法结构，不能报成 invalid 让用户以为数据坏了。
    // 画得出来就正常出 SVG —— 渲染器里不再短路，见上一条。
    await ensureStructureRenderer(async () =>
      fakeRdkitModule("<svg/>", (input) => input.includes("bad") || input.includes("*")),
    );
    assert.deepEqual(resolveStructureCell("C*", SIZE), {
      kind: "text",
      text: "C*",
      reason: "unsupported",
    });

    // 真正的解析失败仍然是 invalid。
    assert.deepEqual(resolveStructureCell("totally-bad", SIZE), {
      kind: "text",
      text: "totally-bad",
      reason: "invalid",
    });
  });
});

describe("renderer readiness signal", () => {
  it("notifies subscribers on injection and clears", () => {
    let notifications = 0;
    const unsubscribe = subscribeStructureRenderer(() => {
      notifications += 1;
    });

    assert.equal(getStructureRendererSnapshot(), false);
    setStructureRenderer(() => "<svg/>");
    assert.equal(getStructureRendererSnapshot(), true);
    assert.equal(notifications, 1);

    setStructureRenderer(null);
    assert.equal(getStructureRendererSnapshot(), false);
    assert.equal(notifications, 2);

    unsubscribe();
    setStructureRenderer(() => "<svg/>");
    assert.equal(notifications, 2, "unsubscribed listener must not fire");
  });

  it("shows raw text before injection and svg after injection for the same table", () => {
    const table = [
      ["name", "smiles"],
      ["benzene", "c1ccccc1"],
    ];

    const before = renderToStaticMarkup(h(StructureTable, { table, headerRow: true }));
    assert.equal(hasStructureRenderer(), false);
    assert.ok(before.includes("c1ccccc1"), "raw SMILES stays visible before injection");
    assert.ok(before.includes("未接入结构渲染器"));

    setStructureRenderer(
      () => '<svg xmlns="http://www.w3.org/2000/svg" data-fake="1"></svg>',
    );
    const after = renderToStaticMarkup(h(StructureTable, { table, headerRow: true }));
    assert.match(after, /src="data:image\/svg\+xml;charset=utf-8,%3Csvg/);
    assert.ok(!after.includes("未接入结构渲染器"), "fallback must disappear after injection");
  });
});

describe("real RDKit WASM", () => {
  it("renders real SMILES to svg, records timing, and draws '*'", async (t) => {
    resetStructureRenderer();

    let factory: (() => Promise<unknown>) | null = null;
    try {
      const { createRequire } = await import("node:module");
      const require = createRequire(import.meta.url);
      const wasmPath = require.resolve("@rdkit/rdkit/RDKit_minimal.wasm");
      const rdkitModule = await import("@rdkit/rdkit");
      const init =
        (rdkitModule as { default?: (options?: unknown) => Promise<unknown> }).default ??
        (rdkitModule as unknown as (options?: unknown) => Promise<unknown>);
      factory = () => init({ locateFile: () => wasmPath });
    } catch (error) {
      t.skip(`无法定位 RDKit WASM: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }

    const ready = await ensureStructureRenderer(factory);
    if (!ready) {
      t.skip(`RDKit WASM 初始化失败: ${getStructureRendererStats().lastError ?? "unknown"}`);
      return;
    }

    const caffeine = resolveStructureCell("CN1C=NC2=C1C(=O)N(C(=O)N2C)C", SIZE);
    if (caffeine.kind !== "svg") assert.fail("caffeine must render to svg");
    assert.match(caffeine.svg, /<svg/);

    const aspirin = resolveStructureCell("CC(=O)OC1=CC=CC=C1C(=O)O", SIZE);
    if (aspirin.kind !== "svg") assert.fail("aspirin must render to svg");
    assert.match(aspirin.svg, /<svg/);

    console.log(`[chem-rdkit-render] caffeine=${caffeine.svg.length}B aspirin=${aspirin.svg.length}B`);

    // `*` 不再是前置拦截的理由：RDKit 把 dummy atom 照画（render.ts:127-141 注释与
    // INV-01 §8「R 基照画」）。`unsupported` 只在渲染器真的吐空/抛错、且源里含 `*`
    // 时才出现，真 WASM 下走不到那条分支 —— 所以这里断言它出 SVG。
    const markush = resolveStructureCell("C*", SIZE);
    if (markush.kind !== "svg") assert.fail("'C*' must render to svg with real RDKit");
    assert.match(markush.svg, /<svg/);

    assert.deepEqual(resolveStructureCell("not_a_smiles!!!", SIZE), {
      kind: "text",
      text: "not_a_smiles!!!",
      reason: "invalid",
    });

    const stats = getStructureRendererStats();
    assert.equal(stats.ready, true);
    assert.ok(stats.renders >= 2);
    assert.ok(stats.maxRenderMs > 0, "real render must record its wall time");
  });
});
