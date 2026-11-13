#!/usr/bin/env node
/**
 * pixel-diff 工具链自检（不需要 Chromium）。
 *
 * 覆盖：
 *   - PNG 编解码：RGBA 往返、5 种行过滤器、CRC 校验、隔行扫描拒绝
 *   - 像素差：0% / 1% / 5%、sum vs max 口径、尺寸不一致
 *   - 差异图渲染
 *   - DOM 指标：归一化、hash 稳定性、文本/控件/表单严格度
 *   - plan 校验（含示例 plan）与视口解析
 *   - 端到端：用合成产物的目录跑 compare.mjs，验证 PASS/FAIL 退出码
 *
 * 用法：node scripts/pixel-diff/selftest.mjs
 * 退出码：0 全部通过；1 有失败。
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

import { crc32, decodePng, encodePng } from "./lib/png.mjs";
import { pixelDiff, renderDiffImage } from "./lib/diff.mjs";
import { compareMetrics, hashText, normalizeText } from "./lib/metrics.mjs";
import { PlanValidationError, parseViewportSpec, validatePlan } from "./lib/plan.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const TMP_ROOT = mkdtempSync(join(tmpdir(), "pixel-diff-selftest-"));

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

let passed = 0;
const failures = [];

function assert(condition, message) {
  if (!condition) throw new Error(message || "断言失败");
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`${message || "值不相等"}：实际 ${JSON.stringify(actual)}，期望 ${JSON.stringify(expected)}`);
  }
}

function assertThrows(fn, pattern, message) {
  let thrown = null;
  try {
    fn();
  } catch (error) {
    thrown = error;
  }
  assert(thrown, message || "应当抛错但没有抛");
  if (pattern) assert(pattern.test(thrown.message), `错误信息不匹配：${thrown.message}`);
}

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    process.stdout.write(`PASS ${name}\n`);
  } catch (error) {
    failures.push({ name, error });
    process.stderr.write(`FAIL ${name}\n     ${error && error.message ? error.message : error}\n`);
  }
}

function makeChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/** 构造使用指定行过滤器的 PNG（只用于测试解码器）。 */
function encodeWithFilters(image, filterForRow) {
  const { width, height, data } = image;
  const channels = 4;
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  const rows = [];
  for (let y = 0; y < height; y += 1) {
    rows.push(Buffer.from(data.buffer, data.byteOffset + y * stride, stride));
  }
  for (let y = 0; y < height; y += 1) {
    const filter = filterForRow(y);
    const base = y * (stride + 1);
    raw[base] = filter;
    const row = rows[y];
    const prev = y > 0 ? rows[y - 1] : Buffer.alloc(stride);
    for (let i = 0; i < stride; i += 1) {
      const a = i >= channels ? row[i - channels] : 0;
      const b = prev[i];
      const c = i >= channels ? prev[i - channels] : 0;
      let predictor = 0;
      switch (filter) {
        case 0:
          predictor = 0;
          break;
        case 1:
          predictor = a;
          break;
        case 2:
          predictor = b;
          break;
        case 3:
          predictor = (a + b) >> 1;
          break;
        case 4:
          predictor = paeth(a, b, c);
          break;
        default:
          throw new Error(`测试构造了未知过滤器 ${filter}`);
      }
      raw[base + 1 + i] = (row[i] - predictor) & 0xff;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    PNG_SIGNATURE,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", deflateSync(raw)),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

function makeImage(width, height, painter) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = painter(x, y);
      const offset = (y * width + x) * 4;
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      data[offset + 3] = a;
    }
  }
  return { width, height, data };
}

function setPixel(image, x, y, [r, g, b, a]) {
  const offset = (y * image.width + x) * 4;
  image.data[offset] = r;
  image.data[offset + 1] = g;
  image.data[offset + 2] = b;
  image.data[offset + 3] = a;
}

function countChanged(mask) {
  let count = 0;
  for (const value of mask) if (value === 1) count += 1;
  return count;
}

function fixtureMetrics({ text = "hello world", controls = { buttons: 2, links: 3 }, env = {}, formValuesHash = "forms" }) {
  const normalized = normalizeText(text);
  const controlsTotal = Object.values(controls).reduce((sum, value) => sum + value, 0);
  return {
    textHash: hashText(normalized),
    textLength: normalized.length,
    controls,
    controlsTotal,
    other: { headings: 1, images: 2, tables: 0, dialogs: 0, forms: 1, iframes: 0 },
    formValuesHash,
    selectorCount: 100,
    env: {
      url: "https://example.test/",
      title: "fixture",
      timezone: "Asia/Shanghai",
      locale: "zh-CN",
      platform: "Linux x86_64",
      userAgent: "fixture",
      devicePixelRatio: 1,
      innerWidth: 1680,
      innerHeight: 1050,
      ...env,
    },
  };
}

function writeCaptureFixture(root, viewport, state, { image, metrics, browser = { product: "HeadlessChrome/131.0.0.0", revision: "@test" } }) {
  const dir = join(root, viewport);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${state}.png`), encodePng(image));
  const meta = {
    schemaVersion: 1,
    tool: "fixture",
    capturedAt: new Date().toISOString(),
    browser,
    viewport: { name: viewport, width: image.width, height: image.height, mobile: false, deviceScaleFactor: 1 },
    state: { name: state, url: "https://example.test/", finalUrl: "https://example.test/", actions: [], maskSelectors: [] },
    metrics,
    warnings: [],
    screenshot: `${viewport}/${state}.png`,
  };
  writeFileSync(join(dir, `${state}.json`), JSON.stringify(meta, null, 2));
}

function runNode(script, args, { expectStatus } = {}) {
  const result = spawnSync(process.execPath, [join(__dirname, script), ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error) throw result.error;
  if (expectStatus !== undefined && result.status !== expectStatus) {
    throw new Error(
      `${script} 退出码 ${result.status}（期望 ${expectStatus}）\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
    );
  }
  return result;
}

async function main() {
  process.stdout.write(`临时目录：${TMP_ROOT}\n`);

  await test("PNG RGBA 编码解码往返一致", () => {
    const image = makeImage(40, 30, (x, y) => [(x * 7 + y * 3) % 256, (x * 5) % 256, (y * 11) % 256, 255]);
    const decoded = decodePng(encodePng(image));
    assertEqual(decoded.width, 40, "宽");
    assertEqual(decoded.height, 30, "高");
    assert(Buffer.compare(Buffer.from(decoded.data), Buffer.from(image.data)) === 0, "解码后的像素应与原图一致");
  });

  await test("PNG 五种行过滤器均可正确解码", () => {
    const image = makeImage(17, 7, (x, y) => [(x * 13 + y) % 256, (x + y * 29) % 256, (x * y) % 256, 255]);
    const filters = [0, 1, 2, 3, 4, 0, 4];
    const png = encodeWithFilters(image, (y) => filters[y]);
    const decoded = decodePng(png);
    assert(Buffer.compare(Buffer.from(decoded.data), Buffer.from(image.data)) === 0, "五种过滤器解码结果应与原图一致");
  });

  await test("PNG CRC 损坏会被拒绝", () => {
    const image = makeImage(8, 8, () => [10, 20, 30, 255]);
    const png = Buffer.from(encodePng(image));
    // 找到 IDAT 数据区并翻转一个字节
    let offset = 8;
    let flipped = false;
    while (offset + 12 <= png.length) {
      const length = png.readUInt32BE(offset);
      const type = png.toString("ascii", offset + 4, offset + 8);
      if (type === "IDAT" && length > 0) {
        png[offset + 8] ^= 0xff;
        flipped = true;
        break;
      }
      offset += 12 + length;
    }
    assert(flipped, "应能找到 IDAT 块");
    assertThrows(() => decodePng(png), /CRC/, "CRC 损坏应报错");
  });

  await test("隔行扫描 PNG 被明确拒绝", () => {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(4, 0);
    ihdr.writeUInt32BE(4, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    ihdr[12] = 1; // Adam7
    const png = Buffer.concat([PNG_SIGNATURE, makeChunk("IHDR", ihdr), makeChunk("IEND", Buffer.alloc(0))]);
    assertThrows(() => decodePng(png), /隔行/, "隔行扫描应报错");
  });

  await test("尺寸不一致直接报不可比", () => {
    const a = makeImage(10, 10, () => [0, 0, 0, 255]);
    const b = makeImage(10, 11, () => [0, 0, 0, 255]);
    assertThrows(() => pixelDiff(a, b), /尺寸不一致/, "尺寸不一致应报错");
  });

  await test("像素差：相同图像 0% 通过", () => {
    const image = makeImage(100, 100, (x, y) => [x % 256, y % 256, 128, 255]);
    const diff = pixelDiff(image, image);
    assertEqual(diff.changedPixels, 0, "差异像素数");
    assertEqual(diff.diffPct, 0, "差异百分比");
    assert(diff.pass, "应通过");
  });

  await test("像素差：1% 像素变化通过（≤2%）", () => {
    const baseline = makeImage(100, 100, () => [0, 0, 0, 255]);
    const current = makeImage(100, 100, () => [0, 0, 0, 255]);
    for (let i = 0; i < 100; i += 1) setPixel(current, i, 0, [100, 100, 100, 255]);
    const diff = pixelDiff(baseline, current);
    assertEqual(diff.changedPixels, 100, "差异像素数");
    assertEqual(diff.diffPct, 1, "差异百分比");
    assert(diff.pass, "1% 应通过 2% 阈值");
    assertEqual(countChanged(diff.mask), 100, "mask 计数");
    assertEqual(diff.bbox.width, 100, "bbox 宽");
    assertEqual(diff.bbox.height, 1, "bbox 高");
  });

  await test("像素差：5% 像素变化不通过（>2%）", () => {
    const baseline = makeImage(100, 100, () => [0, 0, 0, 255]);
    const current = makeImage(100, 100, () => [0, 0, 0, 255]);
    for (let i = 0; i < 500; i += 1) setPixel(current, i % 100, Math.floor(i / 100), [100, 100, 100, 255]);
    const diff = pixelDiff(baseline, current);
    assertEqual(diff.diffPct, 5, "差异百分比");
    assert(!diff.pass, "5% 不应通过 2% 阈值");
  });

  await test("sum 与 max 口径差异符合定义", () => {
    const baseline = makeImage(10, 10, () => [0, 0, 0, 255]);
    const current = makeImage(10, 10, () => [0, 0, 0, 255]);
    setPixel(current, 0, 0, [20, 20, 20, 255]); // sum=60>30，max=20<30
    const sumDiff = pixelDiff(baseline, current, { threshold: 30, channelMode: "sum" });
    const maxDiff = pixelDiff(baseline, current, { threshold: 30, channelMode: "max" });
    assertEqual(sumDiff.changedPixels, 1, "sum 口径应记为差异");
    assertEqual(maxDiff.changedPixels, 0, "max 口径不应记为差异");
  });

  await test("neutralizeBrand 抹平 parchment 与 DSH 白底", () => {
    // Real archive parchment (239,237,231) vs DSH canvas wash (249,250,251).
    const baseline = makeImage(20, 20, () => [239, 237, 231, 255]);
    const current = makeImage(20, 20, () => [249, 250, 251, 255]);
    const raw = pixelDiff(baseline, current, { threshold: 10 });
    const neutral = pixelDiff(baseline, current, { threshold: 10, neutralizeBrand: true });
    assert(raw.changedPixels > 0, "raw 应看到 parchment 差异");
    assertEqual(neutral.changedPixels, 0, "neutralize 后 parchment/白底应相等");
    assert(neutral.pass, "neutralize 应通过");
    assertEqual(neutral.neutralizeBrand, true, "应标记 neutralizeBrand");
  });

  await test("neutralizeBrand 抹平 lime 与 DSH 蓝强调色", () => {
    const baseline = makeImage(10, 10, () => [132, 204, 22, 255]); // Biomni lime
    const current = makeImage(10, 10, () => [65, 118, 230, 255]); // DSH #4176E6
    const raw = pixelDiff(baseline, current, { threshold: 30 });
    const neutral = pixelDiff(baseline, current, { threshold: 30, neutralizeBrand: true });
    assert(raw.changedPixels === 100, "raw 应整图差异");
    assertEqual(neutral.changedPixels, 0, "neutralize 后 lime/蓝应相等");
    assert(neutral.pass, "neutralize 应通过");
  });

  await test("差异图渲染：不变区域压暗、变化像素标红", () => {
    const baseline = makeImage(20, 20, () => [200, 200, 200, 255]);
    const current = makeImage(20, 20, () => [200, 200, 200, 255]);
    setPixel(current, 5, 6, [10, 200, 10, 255]);
    const diff = pixelDiff(baseline, current);
    const rendered = renderDiffImage(baseline, diff);
    const decoded = decodePng(encodePng(rendered));
    const changedOffset = (6 * 20 + 5) * 4;
    assertEqual(decoded.data[changedOffset], 255, "差异像素 R 通道应为 255");
    assertEqual(decoded.data[changedOffset + 1], 0, "差异像素 G 通道应为 0");
    const unchangedOffset = (0 * 20 + 0) * 4;
    assert(decoded.data[unchangedOffset] < 120, "未变像素应被压暗");
  });

  await test("DOM 文本归一化稳定且区分不同文本", () => {
    const variants = ["你好 世界", "你好\u00a0世界", "  你好   世界  ", "你好 \u200b世界"];
    const hashes = new Set(variants.map((text) => hashText(normalizeText(text))));
    assertEqual(hashes.size, 1, "空白/NBSP/零宽字符不应改变 hash");
    assert(hashText(normalizeText("你好 世界")) !== hashText(normalizeText("你好 世 界")), "不同文本应不同 hash");
    assertEqual(normalizeText("a\r\nb"), "a\nb", "CRLF 应归一为 LF");
  });

  await test("DOM 比较：文本一致 + 控件一致 -> PASS", () => {
    const baseline = fixtureMetrics({});
    const current = fixtureMetrics({});
    const result = compareMetrics(baseline, current);
    assert(result.pass, `应通过：${result.reasons.join("；")}`);
  });

  await test("DOM 比较：文本变化 -> FAIL", () => {
    const result = compareMetrics(fixtureMetrics({ text: "hello world" }), fixtureMetrics({ text: "hello there" }));
    assert(!result.pass, "文本变化应失败");
    assert(result.reasons.some((reason) => reason.includes("DOM 文本不一致")), "应给出文本不一致原因");
  });

  await test("DOM 比较：控件总数变化 -> FAIL", () => {
    const result = compareMetrics(
      fixtureMetrics({ controls: { buttons: 2, links: 3 } }),
      fixtureMetrics({ controls: { buttons: 3, links: 3 } }),
    );
    assert(!result.pass, "控件总数变化应失败");
    assert(result.reasons.some((reason) => reason.includes("控件总数")), "应给出控件总数原因");
  });

  await test("DOM 比较：分类变化默认严格 FAIL，--loose-controls 退化为 PASS", () => {
    const baseline = fixtureMetrics({ controls: { buttons: 1, links: 1 } });
    const current = fixtureMetrics({ controls: { buttons: 2, links: 0 } });
    const strict = compareMetrics(baseline, current);
    const loose = compareMetrics(baseline, current, { strictControls: false });
    assert(!strict.pass, "默认应严格比较分类控件");
    assert(loose.pass, "loose 模式总数相同应通过");
  });

  await test("DOM 比较：--strict-forms 才让表单值参与判定", () => {
    const baseline = fixtureMetrics({ formValuesHash: "a" });
    const current = fixtureMetrics({ formValuesHash: "b" });
    assert(compareMetrics(baseline, current).pass, "默认表单值差异只告警");
    assert(!compareMetrics(baseline, current, { strictForms: true }).pass, "strictForms 下应失败");
  });

  await test("plan 解析：示例 plan 校验通过", () => {
    const planPath = join(__dirname, "states", "plan.example.json");
    assert(existsSync(planPath), `示例 plan 不存在：${planPath}`);
    const raw = JSON.parse(readFileSync(planPath, "utf8"));
    const plan = validatePlan(raw);
    assert(plan.states.length > 0, "应有 state");
    assert(plan.viewports.length === 2, "示例 plan 应含两档视口");
    for (const state of plan.states) {
      assert(state.actions.length >= 0, "动作应为数组");
    }
  });

  await test("plan 校验：非法动作类型 / 重名 / 缺 URL 都报错", () => {
    assertThrows(
      () => validatePlan({ baseUrl: "https://x.test", states: [{ name: "a", path: "/", actions: [{ type: "drag" }] }] }),
      /不支持/,
      "未知动作类型应报错",
    );
    assertThrows(
      () =>
        validatePlan({
          baseUrl: "https://x.test",
          states: [
            { name: "dup", path: "/" },
            { name: "dup", path: "/b" },
          ],
        }),
      /重复/,
      "重名 state 应报错",
    );
    assertThrows(() => validatePlan({ states: [{ name: "no-url" }] }), /path 或 url|baseUrl/, "缺 URL 应报错");
  });

  await test("视口解析支持两档写法", () => {
    assertEqual(parseViewportSpec("1680x1050").width, 1680, "宽");
    assertEqual(parseViewportSpec("1680x1050").height, 1050, "高");
    assertEqual(parseViewportSpec("mobile=390x844").name, "mobile", "name");
    assertEqual(parseViewportSpec("mobile=390x844").height, 844, "高");
    assertThrows(() => parseViewportSpec("1680*1050"), /格式错误/, "非法格式应报错");
  });

  await test("真实 Chromium 截图可解码（_ui_capture/pages 存在时）", () => {
    const pagesDir = join(REPO_ROOT, "_ui_capture", "pages");
    if (!existsSync(pagesDir)) {
      process.stdout.write("     （跳过：_ui_capture/pages 不存在）\n");
      return;
    }
    const pngName = readdirSync(pagesDir).find((name) => name.endsWith(".png"));
    if (!pngName) {
      process.stdout.write("     （跳过：目录里没有 PNG）\n");
      return;
    }
    const image = decodePng(readFileSync(join(pagesDir, pngName)));
    assert(image.width > 0 && image.height > 0, "应解析出尺寸");
    const roundtrip = decodePng(encodePng(image));
    assert(
      Buffer.compare(Buffer.from(roundtrip.data), Buffer.from(image.data)) === 0,
      "真实截图重编码往返像素应一致",
    );
  });

  // 端到端：compare.mjs 跑合成产物
  const e2eBaseline = join(TMP_ROOT, "e2e", "baseline");
  const e2eCurrent = join(TMP_ROOT, "e2e", "current");
  const viewport = "desktop-1680x1050";
  const cleanImage = makeImage(1680, 1050, (x, y) => [240, 240, 235, 255]);
  const changedImage = makeImage(1680, 1050, (x, y) => [240, 240, 235, 255]);
  for (let i = 0; i < 1680 * 1050 * 0.05; i += 1) {
    const x = i % 1680;
    const y = Math.floor(i / 1680) % 1050;
    setPixel(changedImage, x, y, [10, 10, 10, 255]);
  }

  await test("端到端：相同截图 + 相同 DOM -> compare.mjs 退出码 0", () => {
    rmSync(join(TMP_ROOT, "e2e"), { recursive: true, force: true });
    writeCaptureFixture(e2eBaseline, viewport, "home", { image: cleanImage, metrics: fixtureMetrics({}) });
    writeCaptureFixture(e2eCurrent, viewport, "home", { image: cleanImage, metrics: fixtureMetrics({}) });
    const reportPath = join(TMP_ROOT, "e2e", "report-pass.json");
    const result = runNode("compare.mjs", ["--baseline", e2eBaseline, "--current", e2eCurrent, "--out", reportPath], {
      expectStatus: 0,
    });
    void result;
    const report = JSON.parse(readFileSync(reportPath, "utf8"));
    assertEqual(report.verdict, "pass", "判定");
    assertEqual(report.summary.passed, 1, "通过数");
  });

  await test("端到端：基线没有渲染环境记录 -> INCONCLUSIVE 退出码 2", () => {
    // 归档基线（Windows 截图）没有 platform/userAgent：跨环境差异无法与真实差异区分，
    // 必须报「不可判定」，不能用一个凑出来的像素百分比当作通过或失败。
    const archived = join(TMP_ROOT, "e2e", "baseline-archived");
    writeCaptureFixture(archived, viewport, "home", {
      image: cleanImage,
      metrics: fixtureMetrics({ env: { platform: undefined, userAgent: undefined } }),
    });
    writeCaptureFixture(e2eCurrent, viewport, "home", { image: cleanImage, metrics: fixtureMetrics({}) });
    const reportPath = join(TMP_ROOT, "e2e", "report-inconclusive.json");
    runNode("compare.mjs", ["--baseline", archived, "--current", e2eCurrent, "--out", reportPath], {
      expectStatus: 2,
    });
    const report = JSON.parse(readFileSync(reportPath, "utf8"));
    assertEqual(report.verdict, "inconclusive", "判定");
    assertEqual(report.summary.inconclusive, 1, "不可判定数");
    const state = report.states.find((item) => item.state === "home");
    assert(state && state.env && state.env.comparable === false, "应标记环境不可比");
  });

  await test("端到端：5% 像素差 -> compare.mjs 退出码 1", () => {
    writeCaptureFixture(e2eCurrent, viewport, "home", { image: changedImage, metrics: fixtureMetrics({}) });
    const reportPath = join(TMP_ROOT, "e2e", "report-fail.json");
    runNode("compare.mjs", ["--baseline", e2eBaseline, "--current", e2eCurrent, "--out", reportPath], {
      expectStatus: 1,
    });
    const report = JSON.parse(readFileSync(reportPath, "utf8"));
    assertEqual(report.verdict, "fail", "判定");
    const state = report.states.find((item) => item.state === "home");
    assert(state && state.pixel && state.pixel.diffPct > 2, "像素差应大于 2%");
    assert(state.reasons.some((reason) => reason.includes("像素差")), "应给出像素差原因");
  });

  await test("端到端：DOM 文本变化 -> compare.mjs 退出码 1", () => {
    writeCaptureFixture(e2eCurrent, viewport, "home", {
      image: cleanImage,
      metrics: fixtureMetrics({ text: "完全不同的一段文本" }),
    });
    const reportPath = join(TMP_ROOT, "e2e", "report-dom-fail.json");
    runNode("compare.mjs", ["--baseline", e2eBaseline, "--current", e2eCurrent, "--out", reportPath], {
      expectStatus: 1,
    });
    const report = JSON.parse(readFileSync(reportPath, "utf8"));
    const state = report.states.find((item) => item.state === "home");
    assert(state.dom && !state.dom.pass, "DOM 应不通过");
  });

  await test("端到端：当前侧缺 state -> compare.mjs 退出码 1", () => {
    rmSync(join(e2eCurrent, viewport, "home.json"), { force: true });
    rmSync(join(e2eCurrent, viewport, "home.png"), { force: true });
    const reportPath = join(TMP_ROOT, "e2e", "report-missing.json");
    runNode("compare.mjs", ["--baseline", e2eBaseline, "--current", e2eCurrent, "--out", reportPath], {
      expectStatus: 1,
    });
  });

  await test("端到端：capture.mjs --check-plan 能离线校验 plan", () => {
    const planPath = join(__dirname, "states", "plan.example.json");
    const result = runNode(
      "capture.mjs",
      ["--plan", planPath, "--check-plan", "--base-url", "https://example.test"],
      { expectStatus: 0 },
    );
    const summary = JSON.parse(result.stdout);
    assertEqual(summary.ok, true, "ok 字段");
    assert(Array.isArray(summary.states) && summary.states.length > 0, "应输出 state 列表");
    for (const state of summary.states) assert(state.url.startsWith("https://example.test"), "URL 应以 base-url 开头");
  });

  process.stdout.write(`\n通过 ${passed} 项，失败 ${failures.length} 项\n`);
  if (failures.length) {
    for (const failure of failures) process.stderr.write(`- ${failure.name}: ${failure.error && failure.error.message}\n`);
    return 1;
  }
  return 0;
}

main()
  .then((code) => {
    try {
      rmSync(TMP_ROOT, { recursive: true, force: true });
    } catch {
      // 清理失败不影响结论
    }
    process.exitCode = code;
  })
  .catch((error) => {
    process.stderr.write(`ERROR: ${error && error.stack ? error.stack : error}\n`);
    process.exitCode = 1;
  });
