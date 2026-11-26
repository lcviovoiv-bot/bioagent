/**
 * 结构列渲染器（RDKit 同步引擎）的单元测试。
 *
 * 本文件分两层：
 *   1. 注入假引擎，锁住 `*` 短路、非法输入、抛错、超时、坐标补齐、资源释放、
 *      以及 `ensureStructureRenderer` 的并发去重；
 *   2. 真跑一次 RDKit WASM（Node 下可加载就断言 `<svg`，加载不了就 skip 并
 *      打印原因，绝不假绿）。
 *
 * 现有 `tests/chem-structure-columns.test.ts` 是契约测试，本文件不改它的断言。
 */
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  STRUCTURE_RENDER_TIMEOUT_MS,
  createStructureRenderer,
  ensureStructureRenderer,
  getStructureRendererStats,
  resetStructureRenderer,
  type StructureMoleculeHandle,
  type StructureRenderEngine,
  type StructureRendererStats,
} from "../src/lib/chem/indigo-renderer";
import {
  hasStructureRenderer,
  resolveStructureCell,
} from "../src/lib/chem/render";

const SIZE = { width: 160, height: 120 };

function emptyStats(): StructureRendererStats {
  return {
    ready: false,
    initAttempts: 0,
    initFailures: 0,
    renders: 0,
    failures: 0,
    timeouts: 0,
    starSkips: 0,
    invalid: 0,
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
    const { h, state } = handle("<svg data-test='x'></svg>");
    const { engine } = engineOf(() => h);
    const render = createStructureRenderer(engine);

    assert.equal(render("CCO", SIZE), "<svg data-test='x'></svg>");
    assert.equal(state.disposed, 1, "mol.delete() must run");
  });

  it("short-circuits Markush '*' before touching the engine", () => {
    const { engine, calls } = engineOf(() => handle("<svg/>").h);
    const stats = emptyStats();
    const render = createStructureRenderer(engine, { stats });

    assert.equal(render("  *c1ccccc1 ", SIZE), null);
    assert.equal(render("C*", SIZE), null);
    assert.deepEqual(calls, [], "engine must not be called for '*'");
    assert.equal(stats.starSkips, 2);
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

  it("discards results that take longer than the timeout", () => {
    let clock = 0;
    const stats = emptyStats();
    const render = createStructureRenderer(engineOf(() => handle("<svg/>").h).engine, {
      stats,
      timeoutMs: STRUCTURE_RENDER_TIMEOUT_MS,
      // 第一次读开始时间，第二次读结束时间：模拟 3s+ 的同步调用。
      now: () => {
        const value = clock;
        clock += STRUCTURE_RENDER_TIMEOUT_MS + 1;
        return value;
      },
    });

    assert.equal(render("CCO", SIZE), null);
    assert.equal(stats.timeouts, 1);
    assert.equal(stats.renders, 0);
  });

  it("builds 2D coordinates when the molecule has none", () => {
    const { h, state } = handle("<svg/>", { has2dCoords: () => false });
    const render = createStructureRenderer(engineOf(() => h).engine);

    assert.equal(render("CCO", SIZE), "<svg/>");
    assert.equal(state.coords, 1);
  });

  it("passes the requested cell size to the engine", () => {
    let seen: { width: number; height: number } | null = null;
    const { h } = handle("<svg/>", {
      toSvg: (width, height) => {
        seen = { width, height };
        return "<svg/>";
      },
    });
    createStructureRenderer(engineOf(() => h).engine)("CCO", { width: 240, height: 180 });
    assert.deepEqual(seen, { width: 240, height: 180 });
  });
});

function fakeRdkitModule(svg: string): {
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
      if (input.includes("bad")) return null;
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

  it("keeps '*' on the text path even with a real engine", async () => {
    await ensureStructureRenderer(async () => fakeRdkitModule("<svg/>"));
    assert.deepEqual(resolveStructureCell("C*", SIZE), {
      kind: "text",
      text: "C*",
      reason: "invalid",
    });
  });
});

describe("real RDKit WASM", () => {
  it("renders real SMILES to svg, and degrades '*', in Node", async (t) => {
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

    console.log(`[chem-indigo-render] caffeine=${caffeine.svg.length}B aspirin=${aspirin.svg.length}B`);

    assert.deepEqual(resolveStructureCell("C*", SIZE), {
      kind: "text",
      text: "C*",
      reason: "invalid",
    });

    const stats = getStructureRendererStats();
    assert.equal(stats.ready, true);
    assert.equal(stats.starSkips, 1);
  });
});
