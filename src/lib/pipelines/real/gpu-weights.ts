import { existsSync, readdirSync, statSync } from "fs";
import {
  GPU_WEIGHT_ENV,
  gpuWeightSubject,
  isGpuWeightSku,
  type GpuWeightSkuId,
} from "@/lib/pipelines/real/gpu-weight-ids";

/**
 * Server-only filesystem gate for GPU weight SKUs.
 * Do not import this file from catalog.ts, formal-use.ts, or any Client
 * Component. Those use gpu-weight-ids.ts so the client bundle never resolves `fs`.
 */
export { GPU_WEIGHT_SKU_IDS, isGpuWeightSku } from "@/lib/pipelines/real/gpu-weight-ids";

/** Operator must name a real device. An empty or cpu mask is not a GPU. */
export function gpuDeviceReady(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.BIOGENIUS_GPU_PRESENT !== "1") return false;
  const devices = (env.CUDA_VISIBLE_DEVICES || env.BIOGENIUS_GPU_DEVICES || "").trim();
  if (!devices || /^(none|cpu|void|-1)$/i.test(devices)) return false;
  return true;
}

export function weightsReady(
  id: GpuWeightSkuId,
  env: NodeJS.ProcessEnv = process.env,
): { ok: boolean; detail: string } {
  const key = GPU_WEIGHT_ENV[id];
  const raw = (env[key] || "").trim();
  if (!raw) return { ok: false, detail: `未设置 ${key}（${gpuWeightSubject(id).tools} 权重未随仓库捆绑）` };
  if (!existsSync(raw)) return { ok: false, detail: `${key} 指向的路径不存在` };
  let info: ReturnType<typeof statSync>;
  try {
    info = statSync(raw);
  } catch {
    return { ok: false, detail: `${key} 无法读取` };
  }
  if (info.isFile()) {
    if (info.size <= 0) return { ok: false, detail: `${key} 指向空文件` };
    return { ok: true, detail: raw };
  }
  if (info.isDirectory()) {
    const entries = readdirSync(raw).filter((name) => name && !name.startsWith("."));
    if (!entries.length) return { ok: false, detail: `${key} 目录是空的` };
    return { ok: true, detail: raw };
  }
  return { ok: false, detail: `${key} 不是权重文件或目录` };
}

/** Null when the SKU is not in this gate. Otherwise a refusal; there is no success path. */
export function gpuWeightRefusal(id: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (!isGpuWeightSku(id)) return null;
  const { name, tools } = gpuWeightSubject(id);
  const gpu = gpuDeviceReady(env);
  const weights = weightsReady(id, env);
  if (!gpu || !weights.ok) {
    const missing: string[] = [];
    if (!gpu) {
      missing.push("GPU（生产机没有 GPU；需要 BIOGENIUS_GPU_PRESENT=1 且 CUDA_VISIBLE_DEVICES 为具体设备）");
    }
    if (!weights.ok) missing.push(weights.detail);
    return `${name}（${id}）需要 GPU 与 ${tools} 权重，当前缺少：${missing.join("；")}。拒绝执行，不返回占位结果。`;
  }
  return `${name}（${id}）已看到 GPU 与权重路径，但 ${tools} 推理未接入本进程。拒绝执行，不返回占位结果。`;
}
