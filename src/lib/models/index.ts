/**
 * 模型目录 / 档位 / 变体 / 路由的单一入口。
 *
 * 分四个文件是为了让"证据"和"推断"分开：
 *   - `catalog.ts`   —— 50 条选择器项（`ui.json → detail.models`）+ 四个维度；
 *   - `variants.ts`  —— `base:effort-X:speed-fast` 解析与下架重定向；
 *   - `profiles.ts`  —— 档位枚举、max→premium、选择器剔除 fast、adaptive 复杂度；
 *   - `router.ts`    —— 档位 → 模型（部署期 env，与 model-tier 同一套变量）。
 */

export * from "./catalog";
export * from "./variants";
export * from "./profiles";
export * from "./router";
