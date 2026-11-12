/**
 * 像素差计算。
 *
 * 判定口径：像素差百分比 = 超过「单像素阈值」的像素数 / 总像素数。
 * 单像素阈值默认取既有做法（docs/biomni-parity/PIXEL-DIFF-20261106.md：sum RGB > 30）：
 *   channelMode=sum（默认）：|ΔR| + |ΔG| + |ΔB| > threshold 记为差异像素
 *   channelMode=max：max(|ΔR|, |ΔG|, |ΔB|) > threshold 记为差异像素
 * 通过阈值（手册 §4.3）= 2%，即 diffPct <= maxPct。
 *
 * 尺寸不一致视为不可比，直接报错，而不是裁剪后硬比。
 */

import { readFileSync, writeFileSync } from "node:fs";
import { decodePng, encodePng } from "./png.mjs";
import { round } from "./util.mjs";

export const DEFAULT_PIXEL_THRESHOLD = 30;
export const DEFAULT_MAX_DIFF_PCT = 2;

export function channelDistance(baselineData, currentData, offset, channelMode) {
  const dR = Math.abs(baselineData[offset] - currentData[offset]);
  const dG = Math.abs(baselineData[offset + 1] - currentData[offset + 1]);
  const dB = Math.abs(baselineData[offset + 2] - currentData[offset + 2]);
  const dA = Math.abs(baselineData[offset + 3] - currentData[offset + 3]);
  const metric = channelMode === "max" ? Math.max(dR, dG, dB) : dR + dG + dB;
  return { dR, dG, dB, dA, metric };
}

/** RGB → HLS in the same units as CSS (`h`/`s`/`l` are 0..1). */
export function rgbToHls(r, g, b) {
  const R = r / 255;
  const G = g / 255;
  const B = b / 255;
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, l, s: 0 };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  switch (max) {
    case R:
      h = (G - B) / d + (G < B ? 6 : 0);
      break;
    case G:
      h = (B - R) / d + 2;
      break;
    default:
      h = (R - G) / d + 4;
      break;
  }
  return { h: h / 6, l, s };
}

/** Fixed mid-gray for brand accents so lime and DSH blue cancel each other. */
export const BRAND_ACCENT_GRAY = 160;

/**
 * Product-approved DSH blue vs Biomni lime/parchment must not block structure
 * acceptance. Collapse near-white parchment/canvas to white, and map
 * high-chroma brand accents (lime ≈ 0.12–0.40, DSH blue ≈ 0.52–0.72) to the
 * same fixed gray before comparing — luminance-preserving gray would still
 * leave lime vs blue as a large residual because their L differs.
 *
 * Mutates a copy; never touches the caller's buffer.
 */
export function neutralizeBrandAndSurfaces(image) {
  const data = new Uint8Array(image.data);
  for (let offset = 0; offset < data.length; offset += 4) {
    const r = data[offset];
    const g = data[offset + 1];
    const b = data[offset + 2];
    const { h, l, s } = rgbToHls(r, g, b);
    // Near-white canvas / parchment (incl. warm cream with mild chroma).
    if (l > 0.88 && s < 0.35) {
      data[offset] = 255;
      data[offset + 1] = 255;
      data[offset + 2] = 255;
      continue;
    }
    if (l > 0.82 && s < 0.22) {
      data[offset] = 255;
      data[offset + 1] = 255;
      data[offset + 2] = 255;
      continue;
    }
    const brandHue =
      (h >= 0.12 && h <= 0.42) || // Biomni lime / olive accents
      (h >= 0.5 && h <= 0.74); // DSH blue accents (#4176E6 ≈ 0.61)
    if (s > 0.2 && l > 0.18 && l < 0.88 && brandHue) {
      data[offset] = BRAND_ACCENT_GRAY;
      data[offset + 1] = BRAND_ACCENT_GRAY;
      data[offset + 2] = BRAND_ACCENT_GRAY;
    }
  }
  return { width: image.width, height: image.height, data };
}

/**
 * @param {{width:number,height:number,data:Uint8Array}} baseline
 * @param {{width:number,height:number,data:Uint8Array}} current
 * @param {{threshold?:number,channelMode?:"sum"|"max",maxPct?:number,neutralizeBrand?:boolean}} options
 */
export function pixelDiff(baseline, current, options = {}) {
  const threshold = options.threshold ?? DEFAULT_PIXEL_THRESHOLD;
  const channelMode = options.channelMode === "max" ? "max" : "sum";
  const maxPct = options.maxPct ?? DEFAULT_MAX_DIFF_PCT;
  const neutralizeBrand = options.neutralizeBrand === true;

  if (!Number.isFinite(threshold) || threshold < 0) throw new Error(`像素阈值非法：${threshold}`);
  if (!Number.isFinite(maxPct) || maxPct < 0 || maxPct > 100) throw new Error(`像素差阈值百分比非法：${maxPct}`);
  if (baseline.width !== current.width || baseline.height !== current.height) {
    throw new Error(
      `截图尺寸不一致，不可比：基线 ${baseline.width}x${baseline.height} ≠ 当前 ${current.width}x${current.height}`,
    );
  }

  const left = neutralizeBrand ? neutralizeBrandAndSurfaces(baseline) : baseline;
  const right = neutralizeBrand ? neutralizeBrandAndSurfaces(current) : current;

  const width = left.width;
  const height = left.height;
  const totalPixels = width * height;
  const mask = new Uint8Array(totalPixels);
  const a = left.data;
  const b = right.data;

  let changedPixels = 0;
  let maxDiff = 0;
  let sumAbs = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      const offset = index * 4;
      const { dR, dG, dB, dA, metric } = channelDistance(a, b, offset, channelMode);
      if (metric > maxDiff) maxDiff = metric;
      sumAbs += (dR + dG + dB) / 3;
      if (metric > threshold) {
        changedPixels += 1;
        mask[index] = 1;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
      // 透明通道只做差异诊断：不参与 RGB 阈值判定，也不计入百分比。
      // Chrome 截图恒为不透明（alpha=255），这里主要防御未来引入带透明的截图。
      if (dA > 32) mask[index] = 2;
    }
  }

  const diffPct = round((changedPixels / totalPixels) * 100, 4);
  return {
    width,
    height,
    totalPixels,
    changedPixels,
    diffPct,
    meanAbsDiff: round(sumAbs / totalPixels, 3),
    maxDiff,
    threshold,
    channelMode,
    maxPct,
    neutralizeBrand,
    pass: diffPct <= maxPct,
    bbox: changedPixels > 0 ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } : null,
    mask,
  };
}

/**
 * 生成差异图：未变像素压暗为灰度，差异像素标红。
 */
export function renderDiffImage(baseline, diff) {
  const { width, height, data } = baseline;
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const offset = i * 4;
    if (diff.mask[i] === 1) {
      out[offset] = 255;
      out[offset + 1] = 0;
      out[offset + 2] = 0;
      out[offset + 3] = 255;
    } else {
      const gray = Math.round(0.299 * data[offset] + 0.587 * data[offset + 1] + 0.114 * data[offset + 2]);
      const dim = Math.round(gray * 0.35);
      out[offset] = dim;
      out[offset + 1] = dim;
      out[offset + 2] = dim;
      out[offset + 3] = 255;
    }
  }
  return { width, height, data: out };
}

/**
 * 从文件路径比较。可选写出差异图。
 */
export function comparePngFiles(baselinePath, currentPath, options = {}) {
  const baseline = decodePng(readFileSync(baselinePath));
  const current = decodePng(readFileSync(currentPath));
  const diff = pixelDiff(baseline, current, options);
  if (options.diffPngPath) {
    // Diff art uses the (optionally neutralized) baseline so brand parchment
    // does not drown the structural red overlay.
    const artBase = options.neutralizeBrand ? neutralizeBrandAndSurfaces(baseline) : baseline;
    const rendered = renderDiffImage(artBase, diff);
    const buffer = encodePng(rendered);
    writeFileSync(options.diffPngPath, buffer);
  }
  return diff;
}
