import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { browserSvg, imageBlobType } from "../src/lib/plot/browser-svg";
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
