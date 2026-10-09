import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { browserSvg, imageBlobType } from "../src/lib/plot/browser-svg";
import { jobFigurePreviews } from "../src/lib/plot/job-preview";
import { publicationSvg } from "../src/lib/plot/captions";

const MATPLOTLIB_PROLOGUE = `<!-- n_plotted=4 n_up=2 n_down=1 n_ns=1 -->
<?xml version="1.0" encoding="utf-8" standalone="no"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN"
  "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<svg xmlns="http://www.w3.org/2000/svg" width="576pt" height="432pt" viewBox="0 0 576 432">
<text>log2 fold change</text>
</svg>
`;

function assertImgSafe(svg: string) {
  const root = svg.search(/<svg\b/);
  assert.ok(root >= 0);
  assert.equal(svg.slice(0, root).includes("<?xml"), false);
  assert.equal(/<!DOCTYPE/i.test(svg), false);
  assert.match(svg, /log2 fold change/);
  assert.match(svg, /n_plotted=4/);
}

describe("browser svg for jobs-page thumbnails", () => {
  it("drops the matplotlib prologue that Chrome refuses to paint in an img", () => {
    const fixed = browserSvg(MATPLOTLIB_PROLOGUE);
    assertImgSafe(fixed);
    assert.match(fixed, /^<!-- n_plotted=4/);
    assert.equal(browserSvg(fixed), fixed);
  });

  it("publication save path emits the same img-safe document", () => {
    assertImgSafe(publicationSvg(MATPLOTLIB_PROLOGUE));
  });

  it("keeps a hand-written svg that already starts at the root", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><text>log2 fold change</text></svg>`;
    assert.equal(browserSvg(svg), svg);
  });

  it("forces an image mime when the response type is missing", () => {
    assert.equal(imageBlobType("figures/volcano.svg", null), "image/svg+xml");
    assert.equal(imageBlobType("volcano.png", "application/octet-stream"), "image/png");
    assert.equal(imageBlobType("volcano.svg", "image/svg+xml; charset=utf-8"), "image/svg+xml");
  });
});

describe("job figure previews", () => {
  const job = "job_volcano";
  const other = "job_other";

  it("shows one png thumbnail and skips the duplicate svg copies", () => {
    const files = [
      { id: "1", name: "figures/volcano.svg", kind: "plot", relPath: `u/p/${job}/out/figures/volcano.svg` },
      { id: "2", name: "figures/volcano.png", kind: "plot", relPath: `u/p/${job}/out/figures/volcano.png` },
      { id: "3", name: "volcano.svg", kind: "plot", relPath: `u/p/${job}/out/volcano.svg` },
      { id: "4", name: "volcano.png", kind: "plot", relPath: `u/p/${job}/out/volcano.png` },
      { id: "5", name: "volcano.pdf", kind: "output", relPath: `u/p/${job}/out/figures/volcano.pdf` },
      { id: "6", name: "volcano.png", kind: "plot", relPath: `u/p/${other}/out/figures/volcano.png` },
    ];
    const shown = jobFigurePreviews(job, files);
    assert.deepEqual(shown.map((file) => file.id), ["2"]);
  });

  it("falls back to the svg when the job only wrote a vector figure", () => {
    const files = [
      { id: "svg", name: "volcano.svg", kind: "plot", relPath: `u/p/${job}/out/volcano.svg` },
      { id: "copy", name: "figures/volcano.svg", kind: "plot", relPath: `u/p/${job}/out/figures/volcano.svg` },
    ];
    const shown = jobFigurePreviews(job, files);
    assert.deepEqual(shown.map((file) => file.id), ["copy"]);
  });

  it("keeps distinct charts and prefers a preview png", () => {
    const files = [
      { id: "v", name: "volcano.png", kind: "plot", relPath: `u/p/${job}/out/figures/volcano.png` },
      { id: "thumb", name: "volcano.preview.png", kind: "plot", relPath: `u/p/${job}/out/figures/volcano.preview.png` },
      { id: "bar", name: "bar.svg", kind: "plot", relPath: `u/p/${job}/out/figures/bar.svg` },
    ];
    const shown = jobFigurePreviews(job, files);
    assert.deepEqual(
      shown.map((file) => file.id).sort(),
      ["bar", "thumb"],
    );
  });
});
