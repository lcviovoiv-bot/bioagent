import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mkdtemp, readFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { PLOT_KINDS } from "../src/lib/plot/captions";
import { runPlot } from "../src/lib/plot/run";
import {
  PUBLICATION_GEOMETRY_NOTES,
  ZS_BASE_PT,
  ZS_FONT,
  ZS_PNG_DPI,
  applyPublicationChrome,
  publicationKindPolicy,
  publicationRecord,
} from "../src/lib/plot/publication-style";

const LEGACY = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420" viewBox="0 0 640 420">
  <text font-family="sans-serif" font-size="12" fill="#0f172a">Volcano plot</text>
  <circle fill="#c0392b"/>
  <rect fill="#1f6aa5" rx="4"/>
</svg>`;

describe("publication style contract", () => {
  it("covers every registered plot kind and only documents real geometry limits", () => {
    assert.ok(PLOT_KINDS.length >= 250, `expected the full registry, got ${PLOT_KINDS.length}`);
    for (const kind of PLOT_KINDS) {
      assert.equal(publicationKindPolicy(kind).styled, true, kind);
    }
    for (const kind of Object.keys(PUBLICATION_GEOMETRY_NOTES)) {
      assert.ok((PLOT_KINDS as readonly string[]).includes(kind), kind);
      assert.ok(PUBLICATION_GEOMETRY_NOTES[kind].length > 20, kind);
    }
  });

  it("rewrites legacy fills and fonts onto the plot-pro theme, once", () => {
    const once = applyPublicationChrome(LEGACY);
    const twice = applyPublicationChrome(once);
    assert.equal(twice, once);
    assert.match(once, /DejaVu Sans/);
    assert.match(once, /data-zs-style="publication"/);
    assert.match(once, /data-zs-palette="okabe-ito"/);
    assert.match(once, /data-zs-png-dpi="450"/);
    assert.match(once, /data-zs-base-pt="7"/);
    assert.match(once, /#D55E00/);
    assert.match(once, /#0072B2/);
    assert.equal(once.includes("#c0392b"), false);
    assert.equal(once.includes("#1f6aa5"), false);
    assert.equal(once.includes("rx="), false);
    assert.equal(/font-family="sans-serif"/.test(once), false);
    const record = publicationRecord("volcano", once);
    assert.equal(record.font_family, ZS_FONT);
    assert.equal(record.base_pt, ZS_BASE_PT);
    assert.equal(record.png_dpi, ZS_PNG_DPI);
    assert.equal(record.palette, "okabe-ito");
    assert.ok(Number(record.width_mm) > 40);
  });

  it("keeps the plot-pro panel kinds on the same chrome", async () => {
    const outDir = await mkdtemp(join(tmpdir(), "plot-pub-"));
    const cases: Array<{ kind: "heatmap" | "box" | "km" | "pca" | "volcano"; sample: string; needle: RegExp }> = [
      {
        kind: "heatmap",
        sample: "gene\tS1\tS2\tS3\nG1\t1\t4\t2\nG2\t3\t2\t1\nG3\t0.5\t1.2\t3.8\n",
        needle: />z</,
      },
      {
        kind: "box",
        sample: "group\tvalue\nA\t1\nA\t2\nA\t3\nB\t4\nB\t5\nB\t6\n",
        needle: /value/,
      },
      {
        kind: "km",
        sample: "time\tevent\tgroup\n12\t1\tA\n24\t0\tA\n18\t1\tB\n30\t0\tB\n",
        needle: /survival probability/,
      },
      {
        kind: "pca",
        sample: "gene\ts1\ts2\ts3\ts4\ng1\t100\t110\t10\t12\ng2\t5\t6\t80\t90\ng3\t40\t42\t41\t39\n",
        needle: /PC1 \(/,
      },
      {
        kind: "volcano",
        sample: "gene\tlog2FC\tpadj\nA\t2\t0.001\nB\t-1.5\t0.2\n",
        needle: /log2 fold change/,
      },
    ];
    for (const item of cases) {
      const result = await runPlot({ kind: item.kind, sourceText: item.sample, outDir, title: "智生" });
      const svg = await readFile(result.file, "utf8");
      assert.match(svg, item.needle, item.kind);
      assert.match(svg, /data-zs-style="publication"/, item.kind);
      assert.equal(svg.includes("智生"), false, item.kind);
      const prov = JSON.parse(await readFile(join(outDir, `${item.kind}.provenance.json`), "utf8")) as { engine: string; palette: string };
      assert.equal(prov.engine, "svg");
      assert.equal(prov.palette, "okabe-ito");
    }
  });
});
