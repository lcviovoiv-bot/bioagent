import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const QA_DIR = join(process.cwd(), "pipelines/tianhe/plots/py");

// svglite writes single-quoted attributes and an exact textLength per label.
function svgliteText(x: number, y: number, label: string, width = 23.2) {
  return `<text x='${x}' y='${y}' text-anchor='middle' style='font-size: 5.97px; font-family: "DejaVu Sans";' textLength='${width}px' lengthAdjust='spacingAndGlyphs'>${label}</text>`;
}

function svgDoc(body: string[]) {
  return `<?xml version='1.0' encoding='UTF-8' ?>\n<svg xmlns='http://www.w3.org/2000/svg' width='252.28pt' height='226.77pt' viewBox='0 0 252.28 226.77'>\n${body.join("\n")}\n</svg>\n`;
}

function boxesAndHits(svg: string) {
  const code = [
    "import sys, json",
    `sys.path.insert(0, ${JSON.stringify(QA_DIR)})`,
    "import figure_qa as q",
    "svg = sys.stdin.read()",
    "b = q.svg_text_boxes(svg)",
    "print(json.dumps({'boxes': len(b), 'hits': len(q.overlapping_labels(b))}))",
  ].join("\n");
  const ran = spawnSync("python3", ["-c", code], { input: svg, encoding: "utf8" });
  return { ran, parsed: ran.status === 0 ? (JSON.parse(ran.stdout) as { boxes: number; hits: number }) : null };
}

describe("figure_qa label layout check", () => {
  const python = spawnSync("python3", ["--version"], { encoding: "utf8" });
  const skip = python.status === 0 ? false : "python3 not available";

  it("reads svglite single-quoted <text> and flags labels stacked on each other", { skip }, () => {
    const stacked = Array.from({ length: 12 }, (_, i) => svgliteText(100 + i, 20, `CAP${String(i).padStart(3, "0")}`));
    const { ran, parsed } = boxesAndHits(svgDoc(stacked));
    assert.equal(ran.status, 0, ran.stderr);
    // A parser that only understands double quotes sees zero boxes and can never fail a figure.
    assert.equal(parsed?.boxes, 12);
    assert.ok((parsed?.hits ?? 0) > 3, `expected many overlapping pairs, got ${parsed?.hits}`);
  });

  it("does not flag well separated svglite labels", { skip }, () => {
    const spread = Array.from({ length: 8 }, (_, i) => svgliteText(30 + i * 28, 20 + (i % 2) * 14, `GENE${i}`));
    const { ran, parsed } = boxesAndHits(svgDoc(spread));
    assert.equal(ran.status, 0, ran.stderr);
    assert.equal(parsed?.boxes, 8);
    assert.equal(parsed?.hits, 0);
  });

  it("ignores single-glyph plot marks such as Kaplan-Meier censor ticks drawn as text", { skip }, () => {
    // Real ggpubr output (lung survival, Tianhe): 71 '+' censor marks lie on the same curve and
    // overlap one another by design. They are marks, not labels, so they must not fail the figure.
    const marks = Array.from({ length: 40 }, (_, i) => svgliteText(60 + (i % 5), 40 + (i % 3), "+", 3.3));
    const labels = [svgliteText(120, 20, "female"), svgliteText(180, 20, "male")];
    const { ran, parsed } = boxesAndHits(svgDoc([...marks, ...labels]));
    assert.equal(ran.status, 0, ran.stderr);
    assert.equal(parsed?.hits, 0);
    assert.equal(parsed?.boxes, 2, "only real labels are boxed");
  });

  it("still reads double-quoted (matplotlib style) text", { skip }, () => {
    const svg = svgDoc([
      `<text x="50" y="20" style="font-size: 8px" text-anchor="middle">PC1</text>`,
      `<text x="50" y="20" style="font-size: 8px" text-anchor="middle">PC1</text>`,
    ]);
    const { ran, parsed } = boxesAndHits(svg);
    assert.equal(ran.status, 0, ran.stderr);
    assert.equal(parsed?.boxes, 2);
    assert.equal(parsed?.hits, 1);
  });

  it("figure_qa CLI fails a figure directory whose svg has stacked labels", { skip }, async () => {
    const dir = await mkdtemp(join(tmpdir(), "figqa-"));
    try {
      const stacked = Array.from({ length: 12 }, (_, i) => svgliteText(100 + i, 20, `CAP${String(i).padStart(3, "0")}`));
      await writeFile(join(dir, "volcano.svg"), svgDoc(stacked), "utf8");
      const code = [
        "import sys, json",
        `sys.path.insert(0, ${JSON.stringify(QA_DIR)})`,
        "import figure_qa as q",
        "from pathlib import Path",
        `errs, warns = q.check_layout(Path(${JSON.stringify(join(dir, "volcano.svg"))}), {})`,
        "print(json.dumps({'errs': errs, 'warns': warns}))",
      ].join("\n");
      const ran = spawnSync("python3", ["-c", code], { encoding: "utf8" });
      assert.equal(ran.status, 0, ran.stderr);
      const out = JSON.parse(ran.stdout) as { errs: string[] };
      assert.ok(out.errs.some((e) => /overlapping text labels/.test(e)), JSON.stringify(out));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
