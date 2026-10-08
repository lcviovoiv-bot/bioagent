import { crc32, deflateSync } from "zlib";
import { GLYPH_H, GLYPH_W, glyphFor } from "@/lib/plot/font5x7";

export type Rgb = readonly [number, number, number];

export function encodePng(width: number, height: number, rgb: Uint8Array): Buffer {
  if (rgb.length !== width * height * 3) {
    throw new Error(`png buffer is ${rgb.length} bytes, expected ${width * height * 3}`);
  }
  const stride = width * 3;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const dest = y * (stride + 1);
    raw[dest] = 0;
    raw.set(rgb.subarray(y * stride, y * stride + stride), dest + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    sig,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 6 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const name = Buffer.from(type, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])) >>> 0, 0);
  return Buffer.concat([length, name, data, crc]);
}

export function fillRgb(width: number, height: number, color: Rgb = [255, 255, 255]): Uint8Array {
  const rgb = new Uint8Array(width * height * 3);
  if (color[0] === 255 && color[1] === 255 && color[2] === 255) {
    rgb.fill(255);
    return rgb;
  }
  for (let i = 0; i < rgb.length; i += 3) {
    rgb[i] = color[0];
    rgb[i + 1] = color[1];
    rgb[i + 2] = color[2];
  }
  return rgb;
}

export function stampDisk(
  rgb: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  color: Rgb,
): void {
  const r2 = radius * radius;
  const x0 = Math.max(0, Math.floor(cx - radius));
  const x1 = Math.min(width - 1, Math.ceil(cx + radius));
  const y0 = Math.max(0, Math.floor(cy - radius));
  const y1 = Math.min(height - 1, Math.ceil(cy + radius));
  for (let y = y0; y <= y1; y++) {
    const dy = y + 0.5 - cy;
    const row = y * width;
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx;
      if (dx * dx + dy * dy > r2) continue;
      const i = (row + x) * 3;
      rgb[i] = color[0];
      rgb[i + 1] = color[1];
      rgb[i + 2] = color[2];
    }
  }
}

export function stampRect(
  rgb: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  w: number,
  h: number,
  color: Rgb,
): void {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(width, Math.ceil(x + w));
  const y1 = Math.min(height, Math.ceil(y + h));
  for (let py = y0; py < y1; py++) {
    const row = py * width;
    for (let px = x0; px < x1; px++) {
      const i = (row + px) * 3;
      rgb[i] = color[0];
      rgb[i + 1] = color[1];
      rgb[i + 2] = color[2];
    }
  }
}

/** Horizontal or vertical stroke. `dash` is on/off length in pixels; 0 draws solid. */
export function strokeLine(
  rgb: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: Rgb,
  thickness = 1,
  dash = 0,
): void {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(len));
  const half = Math.max(0, (thickness - 1) / 2);
  for (let s = 0; s <= steps; s++) {
    if (dash > 0 && Math.floor(s / dash) % 2 === 1) continue;
    const t = s / steps;
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t;
    stampRect(rgb, width, height, x - half, y - half, thickness, thickness, color);
  }
}

export function drawText(
  rgb: Uint8Array,
  width: number,
  height: number,
  text: string,
  x: number,
  y: number,
  color: Rgb,
  scale = 2,
): void {
  let cursor = x;
  for (const ch of text) {
    const rows = glyphFor(ch);
    for (let row = 0; row < GLYPH_H; row++) {
      const bits = rows[row] ?? 0;
      for (let col = 0; col < GLYPH_W; col++) {
        if (((bits >> (GLYPH_W - 1 - col)) & 1) === 0) continue;
        stampRect(rgb, width, height, cursor + col * scale, y + row * scale, scale, scale, color);
      }
    }
    cursor += (GLYPH_W + 1) * scale;
  }
}

export function textWidth(text: string, scale = 2): number {
  return text.length * (GLYPH_W + 1) * scale;
}

export function drawTextRotated(
  rgb: Uint8Array,
  width: number,
  height: number,
  text: string,
  x: number,
  y: number,
  color: Rgb,
  scale = 2,
): void {
  // -90°: text grows upward from (x, y).
  let cursor = y;
  for (const ch of text) {
    const rows = glyphFor(ch);
    for (let row = 0; row < GLYPH_H; row++) {
      const bits = rows[row] ?? 0;
      for (let col = 0; col < GLYPH_W; col++) {
        if (((bits >> (GLYPH_W - 1 - col)) & 1) === 0) continue;
        const px = x + row * scale;
        const py = cursor - (col + 1) * scale;
        stampRect(rgb, width, height, px, py, scale, scale, color);
      }
    }
    cursor -= (GLYPH_W + 1) * scale;
  }
}

export function parseHexColor(hex: string): Rgb {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
