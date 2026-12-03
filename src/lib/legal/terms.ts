/**
 * 服务条款的版本事实（唯一来源）。
 *
 * 为什么是常量而不是数据库表：
 * 条款正文是随代码一起发布的（`src/app/terms/page.tsx`），版本号与正文在同一个
 * 提交里变更，才不会出现「数据库说 v2026-11-25、页面还印着 2026-10-30」。改正文
 * 的人必须同时在这里追加一条历史记录，评审时看得见；如果版本放在 DB 里，改文案
 * 与改版本是两个互不相干的动作，漏一个就记错版本。
 *
 * 版本号用正文的生效日期（ISO `YYYY-MM-DD`），与页面上印的日期一致。不要把
 * 上线日期当版本号：本批只加了接受记录，没有改条款正文。
 */

export type TermsHistoryEntry = {
  /** ISO date (`YYYY-MM-DD`)，同时是 API 里的版本号。 */
  version: string;
  /** 同一版本的生效日期，语义上等于 version；单独命名是为了页面展示。 */
  effectiveDate: string;
  titleZh: string;
  titleEn: string;
};

/** 当前生效的版本。所有写入都必须用这个值，路由里不要另写字面量。 */
export const CURRENT_TERMS_VERSION = "2026-10-30";

/** 版本历史，新版本追加在**前面**（`[0]` 永远是当前版本）。 */
export const TERMS_HISTORY: readonly TermsHistoryEntry[] = [
  {
    version: "2026-10-30",
    effectiveDate: "2026-10-30",
    titleZh: "服务条款（首版）",
    titleEn: "Terms of Service (first version)",
  },
];

export function isCurrentTermsVersion(version: string): boolean {
  return version === CURRENT_TERMS_VERSION;
}

export function findTermsVersion(version: string): TermsHistoryEntry | undefined {
  return TERMS_HISTORY.find((entry) => entry.version === version);
}
