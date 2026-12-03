/**
 * CH-1 前半截：结构列嗅探 + 单元格渲染契约 + 降级。
 *
 * 这里不依赖任何渲染器（本机不能装 Ketcher / Indigo），用注入的 fake 渲染器
 * 锁住三件事：
 *   1. 列名优先、值形态兜底，多列时 `primary` 取首列、`extras` 保持原序；
 *   2. 渲染器缺席 / 抛错 / 返回空串时，单元格必须退化为原文文本 + 原因；
 *   3. 同尺寸同 SMILES 走 LRU 缓存，不重复调用渲染器。
 */
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  STRUCTURE_VALUE_MAX_LENGTH,
  detectStructureColumns,
  looksLikeStructureValue,
} from "../src/lib/chem/structure-columns";
import {
  clearStructureRenderCache,
  renderStructureSvg,
  resolveStructureCell,
  setStructureRenderer,
} from "../src/lib/chem/render";
import { StructureTable } from "../src/components/workbench/biomni/StructureTable";

const SIZE = { width: 160, height: 120 };

beforeEach(() => {
  setStructureRenderer(null);
  clearStructureRenderCache();
});

describe("structure column detection", () => {
  it("detects by column name, case-insensitively", () => {
    const result = detectStructureColumns(
      ["Name", "SMILES", "Molblock"],
      [["aspirin", "CC(=O)Oc1ccccc1C(=O)O", "M  END"]],
    );
    assert.equal(result.reason, "by_name");
    assert.equal(result.primary, "SMILES");
    assert.deepEqual(result.extras, ["Molblock"]);
  });

  it("detects by value shape when headers are opaque", () => {
    const result = detectStructureColumns(
      ["label", "payload"],
      [
        ["a", "c1ccccc1O"],
        ["b", "CC(=O)O"],
        ["c", "n1ccccc1"],
      ],
    );
    assert.equal(result.reason, "by_value");
    assert.equal(result.primary, "payload");
    assert.deepEqual(result.extras, []);
  });

  it("does not flag ordinary text columns", () => {
    const result = detectStructureColumns(
      ["name", "notes"],
      [
        ["alpha", "hello there"],
        ["beta", "no structure here"],
      ],
    );
    assert.equal(result.reason, "none");
    assert.equal(result.primary, null);
    assert.deepEqual(result.extras, []);
  });

  it("keeps extras in original column order and excludes the primary", () => {
    const result = detectStructureColumns(["r2", "name", "r1", "scaffold"], []);
    assert.equal(result.reason, "by_name");
    assert.equal(result.primary, "r2");
    assert.deepEqual(result.extras, ["r1", "scaffold"]);
  });

  it("takes the first detected column as primary", () => {
    const result = detectStructureColumns(["name", "structure", "scaffold"], []);
    assert.equal(result.primary, "structure");
    assert.deepEqual(result.extras, ["scaffold"]);
  });

  it("prefers the column name over the value shape", () => {
    // 列名叫 smiles，即使内容是普通文本，也按列名判定（是否画得出来交给渲染器）。
    const result = detectStructureColumns(["smiles", "note"], [["hello", "world"]]);
    assert.equal(result.reason, "by_name");
    assert.equal(result.primary, "smiles");
  });

  it("rejects values longer than the 256-character cap", () => {
    const long = "C".repeat(STRUCTURE_VALUE_MAX_LENGTH + 44);
    assert.equal(looksLikeStructureValue(long), false);
    const result = detectStructureColumns(["payload"], [[long]]);
    assert.equal(result.reason, "none");
    assert.equal(result.primary, null);
  });

  it("needs a >= 60% hit rate before calling a column structural", () => {
    const result = detectStructureColumns(
      ["payload"],
      [["c1ccccc1"], ["plain text"], ["CC(=O)O"], ["another sentence"], ["n1ccccc1"]],
    );
    // 3/5 = 60% 命中，仍算结构列。
    assert.equal(result.reason, "by_value");
    const below = detectStructureColumns(
      ["payload"],
      [["c1ccccc1"], ["plain text"], ["another sentence"], ["hello world"]],
    );
    assert.equal(below.reason, "none");
  });
});

describe("structure cell contract", () => {
  it("returns no_renderer and degrades to text when no renderer is injected", () => {
    assert.deepEqual(resolveStructureCell("c1ccccc1O", SIZE), {
      kind: "text",
      text: "c1ccccc1O",
      reason: "no_renderer",
    });
  });

  it("captures renderer exceptions as invalid instead of an empty cell", () => {
    setStructureRenderer(() => {
      throw new Error("indigo exploded");
    });
    assert.deepEqual(resolveStructureCell("not-a-molecule", SIZE), {
      kind: "text",
      text: "not-a-molecule",
      reason: "invalid",
    });
  });

  it("treats blank renderer output as invalid", () => {
    setStructureRenderer(() => "   ");
    assert.deepEqual(renderStructureSvg("CCO", SIZE), { svg: null, reason: "invalid" });
  });

  it("caches by `${width}x${height}:${smiles}` and does not re-render", () => {
    let calls = 0;
    setStructureRenderer((smiles) => {
      calls += 1;
      return `<svg data-smiles="${smiles}"></svg>`;
    });

    const first = renderStructureSvg("CC(=O)O", SIZE);
    const second = renderStructureSvg("CC(=O)O", SIZE);
    assert.equal(calls, 1, "same size + smiles must hit the cache");
    assert.deepEqual(first, second);

    renderStructureSvg("CC(=O)O", { width: 240, height: 180 });
    assert.equal(calls, 2, "a different size is a different cache key");
  });
});

describe("structure table rendering", () => {
  it("renders the structure control and text fallback without a renderer", () => {
    const html = renderToStaticMarkup(
      h(StructureTable, {
        table: [
          ["name", "smiles"],
          ["benzene", "c1ccccc1"],
        ],
        headerRow: true,
      }),
    );

    assert.match(html, /data-testid="structure-columns"/);
    assert.match(html, /data-testid="cell-structure"/);
    assert.ok(html.includes("c1ccccc1"), "raw SMILES stays visible");
    assert.ok(html.includes("未接入结构渲染器"), "reason is shown in the cell");
    assert.match(html, /title="未接入结构渲染器，显示原始文本"/);
  });

  it("renders an inline SVG image when a renderer is injected", () => {
    setStructureRenderer(() => '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    const html = renderToStaticMarkup(
      h(StructureTable, {
        table: [
          ["name", "smiles"],
          ["benzene", "c1ccccc1"],
        ],
        headerRow: true,
      }),
    );

    assert.match(html, /data-testid="cell-structure"/);
    assert.match(html, /src="data:image\/svg\+xml;charset=utf-8,%3Csvg/);
    assert.ok(!html.includes("未接入结构渲染器"), "no fallback text when the renderer works");
  });

  it("does not expose a 3D option (no coordinate data this round)", () => {
    const source = readFileSync("src/components/workbench/biomni/StructureTable.tsx", "utf8");
    const viewButtons = source.match(/aria-pressed=\{view ===/g) ?? [];
    assert.equal(viewButtons.length, 2, "only the 2D table / 2D grid toggle exists");
    assert.doesNotMatch(source, /panel\.view3d/);
    assert.match(source, /panel\.view2dTable/);
    assert.match(source, /panel\.view2dGrid/);
  });
});
