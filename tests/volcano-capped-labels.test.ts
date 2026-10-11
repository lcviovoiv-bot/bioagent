import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PLOTS = join(process.cwd(), "pipelines/tianhe/plots");
const VIZ = process.env.ZS_VIZ_PREFIX || join(process.env.HOME || "", "biomni-e1/mamba-root/envs/zs_viz");
const hasEngine = existsSync(join(VIZ, "bin/Rscript")) && existsSync(join(VIZ, "bin/python"));
const skip = hasEngine ? false : "figure engine (zs_viz) not installed on this host";

// Deterministic LCG so the stress table is identical on every host.
function lcg(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function table(capped: number, opts: { identicalFc?: boolean; longNames?: boolean; denseSig?: number } = {}) {
  const rnd = lcg(7);
  const rows = ["gene\tlog2FC\tpadj"];
  for (let i = 0; i < 1500; i++) {
    const fc = (rnd() + rnd() + rnd() - 1.5) * 2.2;
    rows.push(`BG${String(i).padStart(4, "0")}\t${fc.toFixed(4)}\t${Math.max(1e-300, 10 ** -(rnd() * 5)).toExponential(4)}`);
  }
  for (let i = 0; i < (opts.denseSig ?? 0); i++) {
    rows.push(`SIG${String(i).padStart(3, "0")}\t${(1.2 + rnd()).toFixed(4)}\t${(10 ** -(8 + rnd() * 4)).toExponential(4)}`);
  }
  for (let i = 0; i < capped; i++) {
    const fc = opts.identicalFc ? (i % 2 ? 3 : -3) : 2 + rnd() * 0.6;
    const name = opts.longNames ? `LONGGENENAME_FAMILY_MEMBER_${String(i).padStart(3, "0")}` : `CAP${String(i).padStart(3, "0")}`;
    rows.push(`${name}\t${fc.toFixed(4)}\t0`);
  }
  return rows.join("\n") + "\n";
}

function render(dir: string, out: string, topN: number) {
  const env = { ...process.env, ZS_VIZ_PREFIX: VIZ };
  return spawnSync(join(VIZ, "bin/python"), [join(PLOTS, "render.py"), "--data", dir, "--out", out, "--kind", "volcano", "--top-n", String(topN)], { encoding: "utf8", env });
}

function overlapPairs(svgPath: string) {
  const code = [
    "import sys, json",
    `sys.path.insert(0, ${JSON.stringify(join(PLOTS, "py"))})`,
    "import figure_qa as q",
    `svg = open(${JSON.stringify(svgPath)}, encoding='utf-8').read()`,
    "b = q.svg_text_boxes(svg)",
    "print(json.dumps({'boxes': len(b), 'hits': len(q.overlapping_labels(b))}))",
  ].join("\n");
  const ran = spawnSync(join(VIZ, "bin/python"), ["-c", code], { encoding: "utf8" });
  assert.equal(ran.status, 0, ran.stderr);
  return JSON.parse(ran.stdout) as { boxes: number; hits: number };
}

describe("volcano labels when many genes sit at the p-value display cap", () => {
  const cases: Array<[string, number, { identicalFc?: boolean; longNames?: boolean; denseSig?: number }]> = [
    ["60 significant genes in one dense cloud, none capped", 0, { denseSig: 60 }],
    ["60 capped genes with clustered fold changes", 60, {}],
    ["40 capped genes with identical coordinates", 40, { identicalFc: true }],
    ["40 capped genes with long names", 40, { longNames: true }],
  ];
  for (const [name, capped, opts] of cases) {
    it(`draws no stacked labels: ${name}`, { skip, timeout: 120_000 }, async () => {
      const dir = await mkdtemp(join(tmpdir(), "volcano-cap-"));
      try {
        await mkdir(join(dir, "out"), { recursive: true });
        await writeFile(join(dir, "deg.tsv"), table(capped, opts), "utf8");
        const ran = render(dir, join(dir, "out"), 60);
        assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
        const { boxes, hits } = overlapPairs(join(dir, "out", "volcano.svg"));
        assert.ok(boxes > 10, `expected the SVG text to be parsed, got ${boxes} boxes`);
        assert.equal(hits, 0, `${hits} overlapping label pairs`);
        const prov = JSON.parse(await readFile(join(dir, "out", "volcano.provenance.json"), "utf8")) as Record<string, unknown>;
        const extra = (prov.extra ?? prov) as Record<string, unknown>;
        // Only significant genes are labelled, so the request count follows the data, not --top-n.
        assert.ok(Number(extra.n_labels_requested) > 8, `need more labels than the capped budget, got ${extra.n_labels_requested}`);
        if (capped > 0) {
          assert.ok(Number(extra.n_capped_labels_dropped) > 0, "capped labels beyond the budget must be dropped, not stacked");
          assert.ok(Number(extra.n_capped_labels_dropped) <= Number(extra.n_labels_dropped));
        } else {
          assert.equal(Number(extra.n_capped_labels_dropped), 0);
        }
        assert.ok(Number(extra.n_labels_dropped) > 0, "labels beyond the readable budget must be reported as dropped");
        assert.equal(Number(extra.n_labels_requested) - Number(extra.n_labels_drawn), Number(extra.n_labels_dropped));
        const listed = ([] as string[]).concat(extra.labelled as string | string[]);
        assert.equal(listed.length, extra.n_labels_drawn);
        // The provenance must match the picture: a listed gene has to be in the SVG
        // (the full name, or the shortened form ending in an ellipsis).
        const svg = await readFile(join(dir, "out", "volcano.svg"), "utf8");
        const texts = [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
        const missing = listed.filter((g) => !texts.some((t) => t === g || (t.endsWith("\u2026") && g.startsWith(t.slice(0, -1)))));
        assert.deepEqual(missing, [], `labels claimed but not drawn: ${missing.slice(0, 5).join(", ")}`);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
  }
});
