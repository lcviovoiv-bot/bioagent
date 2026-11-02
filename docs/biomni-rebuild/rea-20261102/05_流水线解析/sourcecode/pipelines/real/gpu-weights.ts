import { existsSync, readdirSync, statSync } from "fs";
import {
  GPU_WEIGHT_ENV,
  gpuDeviceReady,
  gpuWeightSubject,
  isGpuWeightSku,
  localProcessCanHoldCuda,
  readTianheGpuQueue,
  type GpuWeightSkuId,
} from "@/lib/pipelines/real/gpu-weight-ids";

/**
 * Server-only filesystem gate for GPU weight SKUs.
 * Do not import this file from catalog.ts, formal-use.ts, or any Client
 * Component. Those use gpu-weight-ids.ts so the client bundle never resolves `fs`.
 */
export { GPU_WEIGHT_SKU_IDS, isGpuWeightSku, gpuDeviceReady } from "@/lib/pipelines/real/gpu-weight-ids";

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

function gpuTargetReady(env: NodeJS.ProcessEnv): { ok: boolean; detail: string } {
  if (env.BIOGENIUS_GPU_PRESENT !== "1") {
    return { ok: false, detail: "GPU（需要 BIOGENIUS_GPU_PRESENT=1；生产机进程默认不能加载 CUDA）" };
  }
  if (localProcessCanHoldCuda(env)) return { ok: true, detail: "本机 CUDA" };
  const queue = readTianheGpuQueue(env);
  if (queue.queue) return { ok: true, detail: `天河 GPU 分区 ${queue.queue}` };
  if (queue.error) return { ok: false, detail: queue.error };
  if (gpuDeviceReady(env)) {
    return {
      ok: false,
      detail:
        "已看到 CUDA 设备，但本进程不能加载 CUDA（未设置 BIOGENIUS_GPU_IN_PROCESS=1）。请设置 BIOGENIUS_TIANHE_GPU_QUEUE，不要改投 ft_test",
    };
  }
  return {
    ok: false,
    detail: "GPU（需要 CUDA_VISIBLE_DEVICES 为具体设备，或 BIOGENIUS_TIANHE_GPU_QUEUE 指向天河 GPU 分区）",
  };
}

/**
 * Null when this is not a GPU-weight SKU, or when a GPU target and a weight
 * path are both present. The runner still fails if the inference program is
 * missing. There is no placeholder sequence or Foundation-lite label.
 */
export function gpuWeightRefusal(id: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (!isGpuWeightSku(id)) return null;
  const { name, tools } = gpuWeightSubject(id);
  const gpu = gpuTargetReady(env);
  const weights = weightsReady(id, env);
  if (!gpu.ok || !weights.ok) {
    const missing: string[] = [];
    if (!gpu.ok) missing.push(gpu.detail);
    if (!weights.ok) missing.push(weights.detail);
    return `${name}（${id}）需要 GPU 与 ${tools} 权重，当前缺少：${missing.join("；")}。拒绝执行，不返回占位结果。`;
  }
  return null;
}
