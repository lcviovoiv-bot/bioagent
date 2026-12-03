/**
 * A08 — 头像上传校验（裁剪结果在服务端**重新验证**，不信任前端声明）
 *
 * 为什么不在服务端裁：本项目依赖里没有图像编解码器（无 sharp / canvas），
 * 增加原生依赖会污染 CI runner（`deps-draft/A08.json` 因此声明零新增依赖）。
 * 所以裁剪在浏览器用 canvas 完成，服务端做三件必须由服务端做的事：
 *
 *  1. 只接受 `data:image/png|jpeg;base64,` 且真正的魔数与声明一致；
 *  2. 从文件头解析真实宽高，要求 **正方形** 且 边长 == `crop.size`、落在 64..1024；
 *  3. 要求 `crop` 的矩形完全落在 `source_width × source_height` 内。
 *
 * 于是"裁剪参数"不是装饰：它必须与上传字节的真实几何一致，否则 400。
 */

export const AVATAR_MIN_SIZE = 64;
export const AVATAR_MAX_SIZE = 1024;
export const AVATAR_MAX_BYTES = 1_500_000;

export type AvatarFormat = "png" | "jpeg";

export class AvatarError extends Error {
  constructor(public code: string, public status: number) {
    super(code);
    this.name = "AvatarError";
  }
}

export type CropRect = { x: number; y: number; size: number; source_width: number; source_height: number };

const SIGNATURES: Record<AvatarFormat, readonly number[]> = {
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  jpeg: [0xff, 0xd8, 0xff],
};

export type DecodedImage = { format: AvatarFormat; bytes: Buffer };

/** 严格解码 data URL：不允许多余参数、不允许空 payload。 */
export function decodeDataUrl(dataUrl: unknown): DecodedImage {
  if (typeof dataUrl !== "string") throw new AvatarError("invalid_avatar", 400);
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!match) throw new AvatarError("invalid_avatar", 400);
  const format = match[1] as AvatarFormat;
  const bytes = Buffer.from(match[2], "base64");
  if (bytes.byteLength === 0) throw new AvatarError("invalid_avatar", 400);
  if (bytes.byteLength > AVATAR_MAX_BYTES) throw new AvatarError("avatar_too_large", 413);
  const signature = SIGNATURES[format];
  if (signature.some((byte, index) => bytes[index] !== byte)) throw new AvatarError("avatar_signature_mismatch", 400);
  return { format, bytes };
}

/** 从文件头取真实宽高（PNG IHDR / JPEG SOFn），不依赖解码库。 */
export function readImageSize(image: DecodedImage): { width: number; height: number } {
  const { format, bytes } = image;
  if (format === "png") {
    if (bytes.byteLength < 24) throw new AvatarError("avatar_truncated", 400);
    if (bytes.toString("ascii", 12, 16) !== "IHDR") throw new AvatarError("avatar_corrupt", 400);
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  // JPEG：顺序扫描段，直到遇到 SOF0/SOF1/SOF2。
  let offset = 2;
  while (offset + 9 < bytes.byteLength) {
    if (bytes[offset] !== 0xff) { offset += 1; continue; }
    const marker = bytes[offset + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
    if (marker === 0xd9 || marker === 0xda) break;
    const length = bytes.readUInt16BE(offset + 2);
    if (length < 2) break;
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      return { width: bytes.readUInt16BE(offset + 7), height: bytes.readUInt16BE(offset + 5) };
    }
    offset += 2 + length;
  }
  throw new AvatarError("avatar_corrupt", 400);
}

export function parseCrop(value: unknown): CropRect {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new AvatarError("invalid_crop", 400);
  const raw = value as Record<string, unknown>;
  const keys = ["x", "y", "size", "source_width", "source_height"];
  if (Object.keys(raw).some((key) => !keys.includes(key))) throw new AvatarError("invalid_crop", 400);
  for (const key of keys) {
    const number = raw[key];
    if (typeof number !== "number" || !Number.isFinite(number) || !Number.isInteger(number) || number < 0) {
      throw new AvatarError("invalid_crop", 400);
    }
  }
  const crop = raw as CropRect;
  if (crop.size < AVATAR_MIN_SIZE || crop.size > AVATAR_MAX_SIZE) throw new AvatarError("invalid_crop", 400);
  if (crop.source_width <= 0 || crop.source_height <= 0) throw new AvatarError("invalid_crop", 400);
  if (crop.x + crop.size > crop.source_width || crop.y + crop.size > crop.source_height) {
    throw new AvatarError("crop_out_of_bounds", 400);
  }
  return crop;
}

/**
 * 校验上传字节与裁剪参数一致：真实图必须是 `crop.size × crop.size` 的正方形。
 * 这条约束让"裁剪"无法被绕过——传一张 4000×3000 的原图会直接 400。
 */
export function verifyCroppedAvatar(image: DecodedImage, crop: CropRect): { width: number; height: number } {
  const size = readImageSize(image);
  if (size.width !== size.height) throw new AvatarError("avatar_not_square", 400);
  if (size.width !== crop.size) throw new AvatarError("avatar_crop_mismatch", 400);
  if (size.width < AVATAR_MIN_SIZE || size.width > AVATAR_MAX_SIZE) throw new AvatarError("invalid_crop", 400);
  return size;
}
