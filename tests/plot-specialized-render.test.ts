import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mkdtemp, readFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { runPlot } from "../src/lib/plot/run";
import { SPECIALIZED_PLOT_KINDS } from "../src/lib/plot/structure-render";
import {
  HELIX_SEQUENCE,
  METHANE_XYZ,
  TETRA_MESH,
  WORD_CLOUD,
  Z_AXIS_ATOMS,
  densityBlob,
  helixAtomTable,
  helixAtoms,
  helixPdb,
} from "./plot-structure-samples";

const DENSITY = densityBlob();

async function figure(kind: string, sourceText: string) {
  const outDir = await mkdtemp(join(tmpdir(), "plot-spec-"));
  const result = await runPlot({
    kind: kind as "mol3d",
    sourceText,
    outDir,
    title: "智生 · should not stick",
  });
  const svg = await readFile(result.file, "utf8");
  const prov = JSON.parse(await readFile(join(outDir, `${kind}.provenance.json`), "utf8")) as {
    renderer?: string;
    geometry?: string;
    geometry_note?: string;
    style: string;
    palette: string;
    engine: string;
  };
  return { svg, prov };
}

function circles(svg: string): Array<{ world: number[]; cx: number; cy: number }> {
  return [...svg.matchAll(/<circle\b([^>]*)\/>/g)].map((match) => {
    const tag = match[1] ?? "";
    const world = /data-world="([^"]+)"/.exec(tag)?.[1]?.split(",").map(Number) ?? [];
    return {
      world,
      cx: Number(/cx="([^"]+)"/.exec(tag)?.[1] ?? "NaN"),
      cy: Number(/cy="([^"]+)"/.exec(tag)?.[1] ?? "NaN"),
    };
  });
}

describe("specialized plot renderers", () => {
  it("projects atoms that differ only in z to different screen positions", async () => {
    const { svg, prov } = await figure("mol3d", Z_AXIS_ATOMS);
    assert.equal(prov.renderer, "cpk-spheres");
    assert.equal(prov.geometry, "orthographic-3d");
    assert.equal(prov.geometry_note, undefined);
    assert.equal(prov.style, "publication");
    assert.match(svg, /data-zs-style="publication"/);
    const atoms = circles(svg).filter((dot) => dot.world.length === 3);
    assert.equal(atoms.length, 2);
    const gap = Math.hypot((atoms[0]?.cx ?? 0) - (atoms[1]?.cx ?? 0), (atoms[0]?.cy ?? 0) - (atoms[1]?.cy ?? 0));
    assert.ok(gap > 20, `expected a camera that uses z, gap=${gap}`);
    assert.equal((svg.match(/data-bond="1"/g) ?? []).length, 0);
  });

  it("builds covalent bonds for a ball-and-stick methane", async () => {
    const { svg, prov } = await figure("ball_stick", METHANE_XYZ);
    assert.equal(prov.renderer, "ball-and-stick");
    assert.equal(svg.match(/data-zs-bonds="(\d+)"/)?.[1], "4");
    assert.ok((svg.match(/data-atom="1"/g) ?? []).length >= 5);
  });

  it("reads PDB coordinates and draws a helix cartoon rather than a scatter", async () => {
    const { svg, prov } = await figure("cartoon", helixPdb());
    assert.equal(prov.renderer, "cartoon-ribbon");
    assert.equal(prov.geometry_note, undefined);
    const worlds = circles(svg);
    assert.equal(worlds.length, 0);
    const helix = svg.match(/data-ss="H"/g) ?? [];
    assert.ok(helix.length >= 8, `helix quads ${helix.length}`);
    const pdb = await figure("mol3d", helixPdb());
    const drawn = circles(pdb.svg).filter((dot) => dot.world.length === 3);
    const source = helixAtoms();
    assert.equal(drawn.length, source.length);
    const hit = drawn.find((dot) => Math.abs((dot.world[2] ?? 99) - source[1].z) < 0.01 && Math.abs((dot.world[0] ?? 99) - source[1].x) < 0.01);
    assert.ok(hit, "PDB columns did not round-trip into the figure");
  });

  it("draws a backbone ribbon and a solvent-accessible surface", async () => {
    const table = helixAtomTable();
    const ribbon = await figure("ribbon", table);
    assert.equal(ribbon.prov.renderer, "backbone-ribbon");
    assert.ok((ribbon.svg.match(/data-ss="trace"/g) ?? []).length >= 8);
    assert.equal(ribbon.svg.includes('data-ss="H"'), false);
    const surface = await figure("surface_protein", table);
    assert.equal(surface.prov.renderer, "solvent-accessible-surface");
    assert.equal(surface.prov.geometry, "isosurface-3d");
    assert.ok(Number(surface.svg.match(/data-zs-triangles="(\d+)"/)?.[1] ?? 0) > 20);
  });

  it("contours a density grid and ray-marches a non-flat volume", async () => {
    const electron = await figure("electron", DENSITY);
    assert.equal(electron.prov.renderer, "electron-density-contours");
    assert.ok(Number(electron.svg.match(/data-zs-contours="(\d+)"/)?.[1] ?? 0) > 12);
    const ray = await figure("raycast_volume", DENSITY);
    assert.equal(ray.prov.renderer, "raymarch");
    assert.match(ray.svg, /data:image\/png;base64,iVBORw0KGgo/);
    const span = Number(ray.svg.match(/data-zs-shade-span="([^"]+)"/)?.[1] ?? 0);
    assert.ok(span > 0.08, `ray march looked flat, span=${span}`);
    const iso = await figure("iso_surface", DENSITY);
    assert.equal(iso.prov.renderer, "marching-surface");
    assert.ok(Number(iso.svg.match(/data-zs-triangles="(\d+)"/)?.[1] ?? 0) > 20);
  });

  it("shades an explicit triangle mesh using vertex depth", async () => {
    const { svg, prov } = await figure("mesh", TETRA_MESH);
    assert.equal(prov.renderer, "triangle-mesh");
    assert.equal(svg.match(/data-zs-mesh-source="([^"]+)"/)?.[1], "triangles");
    assert.equal(svg.match(/data-zs-triangles="(\d+)"/)?.[1], "4");
    const verts = circles(svg).filter((dot) => dot.world.length === 3);
    const origin = verts.find((dot) => dot.world.every((value) => Math.abs(value) < 1e-6));
    const raised = verts.find((dot) => Math.abs((dot.world[2] ?? 0) - 1.3) < 1e-6);
    assert.ok(origin && raised);
    const gap = Math.hypot(origin.cx - raised.cx, origin.cy - raised.cy);
    assert.ok(gap > 8, `mesh projection ignored z, gap=${gap}`);
  });

  it("lays a helical wheel and a projected backbone track", async () => {
    const { svg, prov } = await figure("helix_track", HELIX_SEQUENCE);
    assert.equal(prov.renderer, "helical-wheel");
    assert.equal(prov.geometry, "helix-diagram");
    assert.match(svg, /100 degrees per residue/);
    const residues = [...svg.matchAll(/data-residue="1" cx="([^"]+)" cy="([^"]+)"/g)].map((match) => ({
      x: Number(match[1]),
      y: Number(match[2]),
    }));
    assert.equal(residues.length, 8);
    const xs = residues.map((dot) => dot.x);
    const ys = residues.map((dot) => dot.y);
    assert.ok(Math.max(...xs) - Math.min(...xs) > 80);
    assert.ok(Math.max(...ys) - Math.min(...ys) > 80);
    assert.ok((svg.match(/data-helix-track="1"/g) ?? []).length >= 8);
    assert.match(svg, />K</);
    assert.match(svg, />L</);
  });

  it("places a word cloud and a tag cloud instead of a bar chart", async () => {
    const words = await figure("wordcloud", WORD_CLOUD);
    assert.equal(words.prov.renderer, "word-cloud");
    assert.equal(words.prov.geometry, "glyph-spiral");
    const fonts = [...words.svg.matchAll(/data-glyph="1"[^>]*font-size="([^"]+)"/g)].map((match) => Number(match[1]));
    assert.ok(new Set(fonts.map((size) => size.toFixed(0))).size >= 3, `font sizes ${fonts.join(",")}`);
    const xs = [...words.svg.matchAll(/data-glyph="1" x="([^"]+)"/g)].map((match) => Number(match[1]));
    assert.ok(Math.max(...xs) - Math.min(...xs) > 40);
    assert.equal((words.svg.match(/<rect\b/g) ?? []).length, 1);
    const tags = await figure("tagcloud", WORD_CLOUD);
    assert.equal(tags.prov.renderer, "tag-cloud");
    assert.ok((tags.svg.match(/data-tag="1"/g) ?? []).length >= 8);
    assert.match(tags.svg, />kinase</);
  });

  it("refuses a flat table instead of substituting a schematic", async () => {
    const outDir = await mkdtemp(join(tmpdir(), "plot-spec-bad-"));
    await assert.rejects(
      () => runPlot({ kind: "mol3d", sourceText: "id\tx\ty\tgroup\na\t1\t2\tA\n", outDir }),
      /x, y, and z/,
    );
    await assert.rejects(
      () => runPlot({ kind: "wordcloud", sourceText: "not a table", outDir }),
      /word column/,
    );
  });

  it("keeps the twelve kinds off the schematic provenance note", async () => {
    const inputs: Record<string, string> = {
      mol3d: helixAtomTable(),
      ball_stick: helixAtomTable(),
      cartoon: helixAtomTable(),
      surface_protein: helixAtomTable(),
      electron: helixAtomTable(),
      ribbon: helixAtomTable(),
      raycast_volume: helixAtomTable(),
      iso_surface: helixAtomTable(),
      mesh: helixAtomTable(),
      helix_track: helixAtomTable(),
      wordcloud: WORD_CLOUD,
      tagcloud: WORD_CLOUD,
    };
    assert.deepEqual([...SPECIALIZED_PLOT_KINDS], Object.keys(inputs));
    for (const kind of SPECIALIZED_PLOT_KINDS) {
      const { svg, prov } = await figure(kind, inputs[kind] ?? "");
      assert.equal(prov.geometry_note, undefined, kind);
      assert.equal(prov.engine, "svg", kind);
      assert.equal(prov.palette, "okabe-ito", kind);
      assert.match(svg, /data-zs-style="publication"/, kind);
      assert.match(svg, /DejaVu Sans/, kind);
      assert.equal(/schematic/i.test(JSON.stringify(prov)), false, kind);
      assert.ok(prov.renderer, kind);
    }
  });

  it("does not change the publication panels", async () => {
    const outDir = await mkdtemp(join(tmpdir(), "plot-spec-reg-"));
    const cases = [
      { kind: "heatmap" as const, sample: "gene\tS1\tS2\tS3\nG1\t1\t4\t2\nG2\t3\t2\t1\nG3\t0.5\t1.2\t3.8\n", needle: />z</ },
      { kind: "box" as const, sample: "group\tvalue\nA\t1\nA\t2\nA\t3\nB\t4\nB\t5\nB\t6\n", needle: /value/ },
      { kind: "km" as const, sample: "time\tevent\tgroup\n12\t1\tA\n24\t0\tA\n18\t1\tB\n30\t0\tB\n", needle: /survival probability/ },
      { kind: "pca" as const, sample: "gene\ts1\ts2\ts3\ts4\ng1\t100\t110\t10\t12\ng2\t5\t6\t80\t90\ng3\t40\t42\t41\t39\n", needle: /PC1 \(/ },
      { kind: "volcano" as const, sample: "gene\tlog2FC\tpadj\nA\t2\t0.001\nB\t-1.5\t0.2\n", needle: /log2 fold change/ },
    ];
    for (const item of cases) {
      const result = await runPlot({ kind: item.kind, sourceText: item.sample, outDir, title: "智生" });
      const svg = await readFile(result.file, "utf8");
      assert.match(svg, item.needle, item.kind);
      assert.match(svg, /data-zs-style="publication"/, item.kind);
      assert.equal(svg.includes("data-zs-renderer"), false, item.kind);
      const prov = JSON.parse(await readFile(join(outDir, `${item.kind}.provenance.json`), "utf8")) as { engine: string; geometry_note?: string };
      assert.equal(prov.engine, "svg");
      assert.equal(prov.geometry_note, undefined);
    }
  });
});
