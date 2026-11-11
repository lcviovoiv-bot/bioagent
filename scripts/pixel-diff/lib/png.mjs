/**
 * 无依赖 PNG 解码 / 编码。
 *
 * 为什么自己写而不是用 pngjs：
 *   - pngjs 只是 node_modules 里的传递依赖，并未写进 package.json；
 *   - 捕获镜像里只装 Node + Chromium，不应该为了跑 diff 再引入 npm 依赖；
 *   - Chromium 截图固定是 8 位、非隔行、RGBA/RGB 的 PNG，需求面很小。
 *
 * 支持：位深 8，颜色类型 0(gray) / 2(rgb) / 4(gray+alpha) / 6(rgba)，非隔行。
 * 不支持：调色板(3)、16 位、Adam7 隔行 —— 遇到会明确报错而不是静默算错。
 */

import { deflateSync, inflateSync } from "node:zlib";

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CHANNELS_BY_COLOR_TYPE = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(buffer, start = 0, end = buffer.length) {
  let c = 0xffffffff;
  for (let i = start; i < end; i += 1) {
    c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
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

function readChunks(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8 || !buffer.subarray(0, 8).equals(SIGNATURE)) {
    throw new Error("不是有效的 PNG 文件（签名不匹配）");
  }
  const chunks = [];
  let offset = 8;
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) throw new Error(`PNG 块越界：${type}`);
    const expectedCrc = buffer.readUInt32BE(dataEnd);
    const actualCrc = crc32(buffer, offset + 4, dataEnd);
    if (expectedCrc !== actualCrc) throw new Error(`PNG 块 CRC 校验失败：${type}`);
    chunks.push({ type, data: buffer.subarray(dataStart, dataEnd) });
    offset = dataEnd + 4;
    if (type === "IEND") break;
  }
  return chunks;
}

/**
 * @param {Buffer} buffer
 * @returns {{width:number,height:number,channels:number,data:Uint8Array}} data 为 RGBA
 */
export function decodePng(buffer) {
  const chunks = readChunks(buffer);
  const ihdr = chunks.find((chunk) => chunk.type === "IHDR");
  if (!ihdr || ihdr.data.length < 13) throw new Error("PNG 缺少 IHDR 块");

  const width = ihdr.data.readUInt32BE(0);
  const height = ihdr.data.readUInt32BE(4);
  const bitDepth = ihdr.data[8];
  const colorType = ihdr.data[9];
  const compression = ihdr.data[10];
  const filterMethod = ihdr.data[11];
  const interlace = ihdr.data[12];

  if (width === 0 || height === 0) throw new Error(`PNG 尺寸非法：${width}x${height}`);
  if (bitDepth !== 8) throw new Error(`不支持的 PNG 位深 ${bitDepth}（本工具只支持 8 位）`);
  if (colorType === 3) throw new Error("不支持的 PNG 调色板模式（colorType=3）");
  const channels = CHANNELS_BY_COLOR_TYPE[colorType];
  if (!channels) throw new Error(`不支持的 PNG 颜色类型 ${colorType}`);
  if (compression !== 0) throw new Error(`不支持的 PNG 压缩方法 ${compression}`);
  if (filterMethod !== 0) throw new Error(`不支持的 PNG 过滤方法 ${filterMethod}`);
  if (interlace !== 0) throw new Error("不支持的隔行扫描 PNG（interlace=1）");

  const idat = chunks.filter((chunk) => chunk.type === "IDAT").map((chunk) => chunk.data);
  if (idat.length === 0) throw new Error("PNG 缺少 IDAT 块");

  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const expectedLength = (stride + 1) * height;
  if (raw.length < expectedLength) {
    throw new Error(`PNG 像素数据不足：期望 ${expectedLength} 字节，实际 ${raw.length}`);
  }

  const rgba = new Uint8Array(width * height * 4);
  let previous = new Uint8Array(stride);
  let position = 0;

  for (let y = 0; y < height; y += 1) {
    const filterType = raw[position];
    position += 1;
    const filteredRow = raw.subarray(position, position + stride);
    position += stride;
    const row = new Uint8Array(stride);

    for (let i = 0; i < stride; i += 1) {
      const a = i >= channels ? row[i - channels] : 0;
      const b = previous[i];
      const c = i >= channels ? previous[i - channels] : 0;
      const source = filteredRow[i];
      let value;
      switch (filterType) {
        case 0:
          value = source;
          break;
        case 1:
          value = source + a;
          break;
        case 2:
          value = source + b;
          break;
        case 3:
          value = source + ((a + b) >> 1);
          break;
        case 4:
          value = source + paeth(a, b, c);
          break;
        default:
          throw new Error(`未知的 PNG 行过滤器类型 ${filterType}`);
      }
      row[i] = value & 0xff;
    }

    for (let x = 0; x < width; x += 1) {
      const si = x * channels;
      const di = (y * width + x) * 4;
      if (channels === 1) {
        const gray = row[si];
        rgba[di] = gray;
        rgba[di + 1] = gray;
        rgba[di + 2] = gray;
        rgba[di + 3] = 255;
      } else if (channels === 2) {
        const gray = row[si];
        rgba[di] = gray;
        rgba[di + 1] = gray;
        rgba[di + 2] = gray;
        rgba[di + 3] = row[si + 1];
      } else if (channels === 3) {
        rgba[di] = row[si];
        rgba[di + 1] = row[si + 1];
        rgba[di + 2] = row[si + 2];
        rgba[di + 3] = 255;
      } else {
        rgba[di] = row[si];
        rgba[di + 1] = row[si + 1];
        rgba[di + 2] = row[si + 2];
        rgba[di + 3] = row[si + 3];
      }
    }

    previous = row;
  }

  return { width, height, channels, data: rgba };
}

function makeChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

/**
 * @param {{width:number,height:number,data:Uint8Array|Buffer}} image data 为 RGBA
 * @returns {Buffer}
 */
export function encodePng(image) {
  const { width, height } = image;
  const data = image.data;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`PNG 尺寸非法：${width}x${height}`);
  }
  if (data.length !== width * height * 4) {
    throw new Error(`PNG 像素数据长度不符：期望 ${width * height * 4}，实际 ${data.length}`);
  }

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  const source = Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type 0 (None)
    source.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    SIGNATURE,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", deflateSync(raw, { level: 9 })),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}
