/**
 * Cookie consent state for the public site.
 *
 * The product ships exactly two kinds of cookie-backed storage:
 *
 *   necessary  — the sign-in session and the language preference
 *                (`bioagent.locale`). They cannot be switched off: without them
 *                the page cannot remember who you are or which language to speak.
 *   analytics  — product analytics. **Nothing ships enabled today**; the toggle
 *                exists so a future measurement can be switched on only after a
 *                visitor has said yes.
 *
 * Keeping that distinction in the copy matters more than the banner itself: a
 * banner that offers "Accept All / Decline" over a single necessary cookie is
 * theatre. Here "Decline" genuinely turns off the optional category, and today
 * the optional category is off by default for everybody.
 *
 * State is one JSON record under `bioagent.consent`, mirrored to a cookie so a
 * future server component can gate a script without a round trip. Versioned, and
 * an unreadable record is treated as "not decided" rather than as consent.
 */

export const CONSENT_STORAGE_KEY = "bioagent.consent";
export const CONSENT_COOKIE = "bioagent.consent";
/** Bump when the categories change: an old decision cannot cover a new category. */
export const CONSENT_VERSION = 1;

export type ConsentChoice = "accepted" | "declined" | "custom";

export type ConsentRecord = {
  version: number;
  choice: ConsentChoice;
  /** Optional category. Always false for `declined`. */
  analytics: boolean;
  decidedAt: string;
};

export type ConsentCategory = "necessary" | "analytics";

export const CONSENT_CATEGORIES: readonly ConsentCategory[] = ["necessary", "analytics"];

/** Necessary storage is not optional; only analytics can be granted or refused. */
export function isOptional(category: ConsentCategory): boolean {
  return category !== "necessary";
}

/**
 * Builds the record for one of the banner's three answers. `accepted` always
 * means every optional category is granted and `declined` always means none is,
 * whatever the settings dialog happened to show; only `custom` carries the
 * individual toggles.
 */
export function makeConsent(
  choice: ConsentChoice,
  analytics: boolean,
  now: Date = new Date(),
): ConsentRecord {
  const granted = choice === "accepted" ? true : choice === "declined" ? false : analytics;
  return {
    version: CONSENT_VERSION,
    choice,
    analytics: granted,
    decidedAt: now.toISOString(),
  };
}

/** Parses a raw stored value; anything malformed or from an older version is "not decided". */
export function parseConsent(raw: string | null | undefined): ConsentRecord | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const value = parsed as Partial<ConsentRecord>;
  if (value.version !== CONSENT_VERSION) return null;
  if (value.choice !== "accepted" && value.choice !== "declined" && value.choice !== "custom") return null;
  if (typeof value.analytics !== "boolean") return null;
  if (typeof value.decidedAt !== "string" || Number.isNaN(Date.parse(value.decidedAt))) return null;
  // A declined record that carries analytics consent contradicts itself; refuse
  // to guess which half was meant.
  if (value.choice === "declined" && value.analytics) return null;
  return {
    version: CONSENT_VERSION,
    choice: value.choice,
    analytics: value.analytics,
    decidedAt: value.decidedAt,
  };
}

export function serializeConsent(record: ConsentRecord): string {
  return JSON.stringify(record);
}

/** True when the visitor has made a decision, so the banner should stay closed. */
export function hasDecided(record: ConsentRecord | null): boolean {
  return record !== null;
}

/** Analytics may run only after an explicit grant. */
export function allowsAnalytics(record: ConsentRecord | null): boolean {
  return record?.analytics === true;
}

export type ConsentCopy = {
  title: string;
  body: string;
  acceptAll: string;
  decline: string;
  settings: string;
  close: string;
  save: string;
  dialogTitle: string;
  necessaryTitle: string;
  necessaryBody: string;
  analyticsTitle: string;
  analyticsBody: string;
  alwaysOn: string;
  optional: string;
};

const COPY_ZH: ConsentCopy = {
  title: "我们使用 Cookie",
  body: "必要 Cookie 用于保持登录状态和记住界面语言，始终启用。产品分析默认关闭，只有你同意后才会开启。",
  acceptAll: "接受全部",
  decline: "拒绝",
  settings: "Cookie 设置",
  close: "关闭",
  save: "保存选择",
  dialogTitle: "Cookie 设置",
  necessaryTitle: "必要 Cookie",
  necessaryBody: "登录会话与界面语言。关闭后无法保持登录，因此始终启用。",
  analyticsTitle: "产品分析",
  analyticsBody: "统计功能使用情况以改进产品。当前未启用。",
  alwaysOn: "始终启用",
  optional: "可选",
};

const COPY_EN: ConsentCopy = {
  title: "We use cookies",
  body: "Necessary cookies keep you signed in and remember your language, so they are always on. Product analytics is off by default and only runs after you agree.",
  acceptAll: "Accept All",
  decline: "Decline",
  settings: "Cookie Settings",
  close: "Close",
  save: "Save choices",
  dialogTitle: "Cookie Settings",
  necessaryTitle: "Necessary cookies",
  necessaryBody: "Sign-in session and interface language. Turning them off would drop your session, so they stay on.",
  analyticsTitle: "Product analytics",
  analyticsBody: "Usage statistics that help improve the product. Not enabled today.",
  alwaysOn: "Always on",
  optional: "Optional",
};

export function consentCopy(locale: "zh" | "en"): ConsentCopy {
  return locale === "en" ? COPY_EN : COPY_ZH;
}

/** Reads the record from a Storage-like object without throwing in private mode. */
export function readConsent(storage: Pick<Storage, "getItem"> | null | undefined): ConsentRecord | null {
  if (!storage) return null;
  try {
    return parseConsent(storage.getItem(CONSENT_STORAGE_KEY));
  } catch {
    return null;
  }
}

/**
 * Persists the decision and mirrors it to a cookie. Returns the record even when
 * storage is unavailable: the banner still needs something to render as decided
 * for this page view.
 */
export function writeConsent(
  record: ConsentRecord,
  storage: Pick<Storage, "setItem"> | null | undefined,
  cookies: { write?: (value: string) => void } | null | undefined,
): ConsentRecord {
  try {
    storage?.setItem(CONSENT_STORAGE_KEY, serializeConsent(record));
  } catch {
    // Private mode / quota: the in-memory decision still applies to this view.
  }
  try {
    cookies?.write?.(record.analytics ? "granted" : "denied");
  } catch {
    // Same.
  }
  return record;
}
