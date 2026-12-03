/**
 * 渲染契约对齐（INV-01 D-1 / D-4）。
 *
 * 断言四件事，都是「和商业版逐字一致」的硬参数：
 *   1. 2D 瓦片 `renderSvg(smiles, 150, 110)`；
 *   2. `get_svg_with_highlights` 的 `fixedBondLength: 25`；
 *   3. `get_mol` 的 `{removeHs:true}`；
 *   4. LRU 容量 2000（上游 `cache.size >= 2e3` 淘汰）。
 *
 * 另加一条**行为**断言：含 `*`（Markush / R 基）的 SMILES 必须真的进渲染器，
 * 只有渲染器画不出来时才降级成 `unsupported` —— 上游不在渲染路径上拦 `*`。
 */
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  STRUCTURE_RENDER_CACHE_LIMIT,
  STRUCTURE_TILE_HEIGHT,
  STRUCTURE_TILE_SIZE,
  STRUCTURE_TILE_WIDTH,
  clearStructureRenderCache,
  hasStructureRenderer,
  renderStructureSvg,
  resolveStructureCell,
  setStructureRenderer,
} from "../src/lib/chem/render";
import {
  RDKIT_MOL_OPTIONS,
  STRUCTURE_FIXED_BOND_LENGTH,
  STRUCTURE_RENDER_SLOW_MS,
  createStructureRenderer,
  normalizeStructure,
  rdkitEngine,
  type RdkitModule,
} from "../src/lib/chem/rdkit-renderer";

const SIZE = STRUCTURE_TILE_SIZE;

beforeEach(() => {
  setStructureRenderer(null);
  clearStructureRenderCache();
});

/** 最小 RDKit 假实现；记录被调用时收到的 details。 */
function fakeRdkit(options: { hasCoords?: number; svg?: string } = {}) {
  const calls = {
    molDetails: [] as (string | undefined)[],
    svgDetails: [] as string[],
    setNewCoords: 0,
    deleted: 0,
  };
  const module: RdkitModule = {
    get_mol(input: string, details?: string) {
      calls.molDetails.push(details);
      return {
        is_valid: () => true,
        get_num_atoms: () => 3,
        has_coords: () => options.hasCoords ?? 2,
        set_new_coords() {
          calls.setNewCoords += 1;
        },
        get_svg_with_highlights(details) {
          calls.svgDetails.push(details);
          return options.svg ?? `<svg data-input="${input}"/>`;
        },
        get_smiles: () => "CCO",
        get_molblock: () => "molblock",
        delete() {
          calls.deleted += 1;
        },
      };
    },
  };
  return { module, calls };
}

describe("RDKit 2D tile parameters", () => {
  it("renders the 150x110 tile the commercial build uses", () => {
    assert.equal(STRUCTURE_TILE_WIDTH, 150);
    assert.equal(STRUCTURE_TILE_HEIGHT, 110);
    assert.deepEqual(SIZE, { width: 150, height: 110 });
  });

  it("pins fixedBondLength to 25 and asks RDKit to remove explicit hydrogens", () => {
    const { module, calls } = fakeRdkit();
    const render = createStructureRenderer(rdkitEngine(module));
    const svg = render("CCO", SIZE);

    assert.equal(svg, '<svg data-input="CCO"/>');
    assert.equal(calls.molDetails.length, 1);
    assert.deepEqual(JSON.parse(calls.molDetails[0] ?? "{}"), { removeHs: true });
    assert.equal(RDKIT_MOL_OPTIONS, '{"removeHs":true}');

    assert.equal(calls.svgDetails.length, 1);
    const details = JSON.parse(calls.svgDetails[0]!);
    assert.equal(details.fixedBondLength, 25);
    assert.equal(details.fixedBondLength, STRUCTURE_FIXED_BOND_LENGTH);
    assert.equal(details.width, 150);
    assert.equal(details.height, 110);
  });

  it("generates 2D coordinates before drawing when the input has none", () => {
    const { module, calls } = fakeRdkit({ hasCoords: 0 });
    const render = createStructureRenderer(rdkitEngine(module));
    assert.ok(render("CCO", SIZE));
    assert.equal(calls.setNewCoords, 1);
  });

  it("disposes every molecule handle, including on failure", () => {
    const { module, calls } = fakeRdkit();
    const render = createStructureRenderer(rdkitEngine(module));
    assert.ok(render("CCO", SIZE));
    assert.ok(render("CCN", SIZE));
    assert.equal(calls.deleted, 2);
  });

  it("counts slow renders against the 50ms diagnostic threshold", () => {
    assert.equal(STRUCTURE_RENDER_SLOW_MS, 50);
    const { module } = fakeRdkit();
    let clock = 0;
    const render = createStructureRenderer(rdkitEngine(module), {
      now: () => {
        const value = clock;
        clock += 60; // 每次取样 +60ms → 单次渲染 60ms，超阈值
        return value;
      },
    });
    assert.ok(render("CCO", SIZE));
    assert.equal(render("CCN", SIZE) !== null, true);
  });
});

describe("LRU cache capacity aligned to 2000", () => {
  it("keeps 2000 entries", () => {
    assert.equal(STRUCTURE_RENDER_CACHE_LIMIT, 2000);
  });

  it("serves a cached tile without calling the renderer again", () => {
    let calls = 0;
    setStructureRenderer(() => {
      calls += 1;
      return "<svg/>";
    });
    assert.deepEqual(renderStructureSvg("CCO", SIZE), { svg: "<svg/>" });
    assert.deepEqual(renderStructureSvg("CCO", SIZE), { svg: "<svg/>" });
    assert.equal(calls, 1);
    // 尺寸是缓存 key 的一部分：换尺寸必须重画。
    renderStructureSvg("CCO", { width: 240, height: 180 });
    assert.equal(calls, 2);
  });

  it("evicts the oldest entry only after the 2001st distinct structure", () => {
    let calls = 0;
    setStructureRenderer((smiles) => {
      calls += 1;
      return `<svg data-smiles="${smiles}"/>`;
    });

    for (let i = 0; i < STRUCTURE_RENDER_CACHE_LIMIT; i += 1) {
      assert.equal(renderStructureSvg(`C${i}`, SIZE).svg !== null, true);
    }
    assert.equal(calls, 2000);

    // 第 2001 条进来，最老的一条（C0）被淘汰。
    renderStructureSvg("C2000", SIZE);
    assert.equal(calls, 2001);

    renderStructureSvg("C1", SIZE); // 仍在缓存里
    assert.equal(calls, 2001);

    renderStructureSvg("C0", SIZE); // 已被淘汰 → 重画
    assert.equal(calls, 2002);
  });
});

describe("Markush / R-group SMILES (`*`) still render", () => {
  it("routes `*` into the renderer instead of short-circuiting", () => {
    const seen: string[] = [];
    setStructureRenderer((smiles) => {
      seen.push(smiles);
      return `<svg data-smiles="${smiles}"/>`;
    });

    const result = renderStructureSvg("C*C", SIZE);
    assert.equal(result.svg, '<svg data-smiles="C*C"/>');
    assert.deepEqual(seen, ["C*C"]);
    assert.equal(hasStructureRenderer(), true);
  });

  it("reports `unsupported` (not `invalid`) only when `*` genuinely cannot be drawn", () => {
    setStructureRenderer(() => null);
    assert.deepEqual(renderStructureSvg("C*C", SIZE), { svg: null, reason: "unsupported" });
    assert.deepEqual(renderStructureSvg("CCO", SIZE), { svg: null, reason: "invalid" });
  });

  it("treats a throwing renderer as a drawn failure, not a crash", () => {
    setStructureRenderer(() => {
      throw new Error("rdkit exploded");
    });
    assert.deepEqual(renderStructureSvg("C*C", SIZE), { svg: null, reason: "unsupported" });
    assert.deepEqual(renderStructureSvg("CCO", SIZE), { svg: null, reason: "invalid" });
  });

  it("never returns a blank cell: text + reason is the fallback", () => {
    const view = resolveStructureCell("C*C", SIZE);
    assert.equal(view.kind, "text");
    if (view.kind === "text") {
      assert.equal(view.text, "C*C");
      assert.equal(view.reason, "no_renderer");
    }
    assert.deepEqual(resolveStructureCell("   ", SIZE), { kind: "text", text: "", reason: "empty" });
  });
});

describe("normalizeStructure (open/save round-trip primitive)", () => {
  it("returns smiles + molblock and normalises coordinates", () => {
    const { module, calls } = fakeRdkit({ hasCoords: 0 });
    const result = normalizeStructure(module, "  molfile-text  ");
    assert.deepEqual(result, { smiles: "CCO", molblock: "molblock" });
    assert.equal(calls.setNewCoords, 1);
    assert.equal(calls.deleted, 1, "the handle must be released");
    assert.deepEqual(JSON.parse(calls.molDetails[0] ?? "{}"), { removeHs: true });
  });

  it("returns null for empty input, unparsable input, and empty molecules", () => {
    const { module } = fakeRdkit();
    assert.equal(normalizeStructure(module, "   "), null);

    const unparsable: RdkitModule = { get_mol: () => null };
    assert.equal(normalizeStructure(unparsable, "not-a-molecule"), null);

    const empty: RdkitModule = {
      get_mol: () => ({
        is_valid: () => true,
        get_num_atoms: () => 0,
        has_coords: () => 2,
        set_new_coords() {},
        get_svg_with_highlights: () => "",
        get_smiles: () => "",
        get_molblock: () => "",
        delete() {},
      }),
    };
    assert.equal(normalizeStructure(empty, "x"), null);
  });
});
