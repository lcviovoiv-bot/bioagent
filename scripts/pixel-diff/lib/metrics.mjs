/**
 * DOM 文本 / 控件数量指标采集与归一化。
 *
 * 判定口径（手册 §4.3）：DOM 文本与控件数量「完全一致」。
 * 本工具默认按更严格的口径执行：
 *   - textHash：归一化后的可见文本 sha256 前 16 位，必须相等；
 *   - controlsTotal：交互控件总数必须相等；
 *   - 每类控件数量必须相等（--loose-controls 可退化为只比总数）。
 * 辅助指标（标题/图片/表格/对话框/表单/iframe/输入值）只报告差异，不参与通过判定，
 * 除非显式打开 --strict-forms。
 *
 * 归一化规则（对基线/当前对称应用，因此可重复）：
 *   1. Unicode NFC；
 *   2. 去掉零宽字符（U+200B–U+200D、U+FEFF）；
 *   3. NBSP -> 普通空格；
 *   4. 行尾统一为 \n；
 *   5. 连续空格/Tab 合并为一个空格，行首行尾空格去掉，连续空行合并。
 * 不做数字/时间戳剔除 —— 动态内容用 maskSelectors 遮掉，而不是放宽比较。
 */

import { createHash } from "node:crypto";

export const CONTROL_KEYS = [
  "buttons",
  "links",
  "textboxes",
  "checkboxes",
  "radios",
  "selects",
  "tabs",
  "menuitems",
  "files",
];

export const AUX_KEYS = ["headings", "images", "tables", "dialogs", "forms", "iframes"];

export function normalizeText(text) {
  return String(text ?? "")
    .normalize("NFC")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function hashText(text) {
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, 16);
}

export function totalControls(controls) {
  let total = 0;
  for (const key of CONTROL_KEYS) total += Number(controls && controls[key]) || 0;
  return total;
}

/**
 * 注入页面执行的采集表达式。返回 JSON 字符串。
 * 已通过 [data-pixel-mask] 标记的元素会从文本和控件统计中剔除。
 */
const COLLECT_EXPRESSION = `(() => {
  const masked = (el) => !!(el.closest && el.closest("[data-pixel-mask]"));
  const rendered = (el) => {
    const style = getComputedStyle(el);
    if (style.visibility === "hidden" || style.display === "none" || style.opacity === "0") return false;
    return true;
  };
  const collect = (selector) =>
    Array.from(document.querySelectorAll(selector)).filter((el) => !masked(el) && rendered(el));

  const controls = {
    buttons: collect('button, [role="button"], input[type="button"], input[type="submit"]').length,
    links: collect('a[href], [role="link"]').length,
    textboxes: collect('input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="password"], input[type="tel"], input[type="number"], input[type="url"], textarea, [role="textbox"]').length,
    checkboxes: collect('input[type="checkbox"], [role="checkbox"], [role="switch"]').length,
    radios: collect('input[type="radio"], [role="radio"]').length,
    selects: collect('select, [role="combobox"], [role="listbox"]').length,
    tabs: collect('[role="tab"]').length,
    menuitems: collect('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]').length,
    files: collect('input[type="file"]').length,
  };

  const other = {
    headings: collect('h1, h2, h3, h4, h5, h6, [role="heading"]').length,
    images: collect('img, [role="img"]').length,
    tables: collect("table").length,
    dialogs: collect('[role="dialog"], dialog[open]').length,
    forms: collect("form").length,
    iframes: collect("iframe").length,
  };

  const bodyText = document.body ? document.body.innerText : "";
  const formValues = collect("input, textarea, select").map((el) => {
    try {
      return String(el.value ?? "");
    } catch {
      return "";
    }
  });

  const env = {
    url: location.href,
    title: document.title,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    locale: navigator.language,
    devicePixelRatio: window.devicePixelRatio,
    // platform/userAgent 是「能不能比」的门槛：Windows ClearType 与 Linux
    // FreeType 的字体栅格化不同，同一张基线跨过去对比，残差主要来自抗锯齿。
    platform: navigator.platform,
    userAgent: navigator.userAgent,
    fontProbe: (() => {
      try {
        const ctx = document.createElement("canvas").getContext("2d");
        if (!ctx) return null;
        const probe = (family) => {
          ctx.font = '16px "' + family + '"';
          return Math.round(ctx.measureText("Biomni parity 0123 WWW").width * 100) / 100;
        };
        return { system: probe("system-ui"), segoe: probe("Segoe UI"), noto: probe("Noto Sans"), arimo: probe("Arimo") };
      } catch (error) {
        return null;
      }
    })(),
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    bodyFontFamily: document.body ? getComputedStyle(document.body).fontFamily : "",
    cjkFontAvailable: (() => {
      try {
        return document.fonts.check('12px "Noto Sans CJK SC"') || document.fonts.check('12px "Noto Sans CJK JP"');
      } catch {
        return false;
      }
    })(),
  };

  return JSON.stringify({
    text: bodyText,
    controls,
    other,
    formValues,
    env,
    selectorCount: document.querySelectorAll("*").length,
  });
})()`;

export async function collectMetrics(cdp, { includeText = false } = {}) {
  const rawJson = await cdp.evaluate(COLLECT_EXPRESSION, { awaitPromise: false });
  let raw;
  try {
    raw = JSON.parse(rawJson);
  } catch {
    throw new Error("DOM 指标采集返回了非 JSON 内容");
  }

  const normalizedText = normalizeText(raw.text);
  const controls = {};
  for (const key of CONTROL_KEYS) controls[key] = Number(raw.controls && raw.controls[key]) || 0;
  const other = {};
  for (const key of AUX_KEYS) other[key] = Number(raw.other && raw.other[key]) || 0;

  const metrics = {
    textHash: hashText(normalizedText),
    textLength: normalizedText.length,
    controls,
    controlsTotal: totalControls(controls),
    other,
    formValuesHash: hashText(normalizeText((raw.formValues || []).join("\u0001"))),
    selectorCount: Number(raw.selectorCount) || 0,
    env: raw.env || {},
  };
  if (includeText) metrics.text = normalizedText;
  return metrics;
}

/**
 * 比较两份 metrics（来自 capture.mjs 写出的 *.json 的 metrics 字段）。
 * @returns {{pass:boolean,text:object,controls:object,aux:object,reasons:string[]}}
 */
export function compareMetrics(baseline, current, { strictControls = true, strictForms = false } = {}) {
  const reasons = [];
  const textPass = baseline.textHash === current.textHash;
  if (!textPass) {
    reasons.push(
      `DOM 文本不一致：基线 ${baseline.textHash}（${baseline.textLength} 字符）≠ 当前 ${current.textHash}（${current.textLength} 字符）`,
    );
  }

  const perType = {};
  const controlDiffs = [];
  for (const key of CONTROL_KEYS) {
    const a = Number(baseline.controls && baseline.controls[key]) || 0;
    const b = Number(current.controls && current.controls[key]) || 0;
    perType[key] = { baseline: a, current: b, pass: a === b };
    if (a !== b) controlDiffs.push(`${key}: ${a} → ${b}`);
  }
  const totalA = Number(baseline.controlsTotal);
  const totalB = Number(current.controlsTotal);
  const totalPass = totalA === totalB;
  if (!totalPass) reasons.push(`控件总数不一致：基线 ${totalA} ≠ 当前 ${totalB}`);
  if (strictControls && controlDiffs.length) {
    reasons.push(`分类控件数量不一致：${controlDiffs.join("；")}`);
  }

  const controlsPass = totalPass && (!strictControls || controlDiffs.length === 0);

  const aux = {
    headings: { baseline: baseline.other && baseline.other.headings, current: current.other && current.other.headings },
    images: { baseline: baseline.other && baseline.other.images, current: current.other && current.other.images },
    tables: { baseline: baseline.other && baseline.other.tables, current: current.other && current.other.tables },
    dialogs: { baseline: baseline.other && baseline.other.dialogs, current: current.other && current.other.dialogs },
    forms: { baseline: baseline.other && baseline.other.forms, current: current.other && current.other.forms },
    iframes: { baseline: baseline.other && baseline.other.iframes, current: current.other && current.other.iframes },
    formValues: {
      baseline: baseline.formValuesHash,
      current: current.formValuesHash,
      pass: baseline.formValuesHash === current.formValuesHash,
    },
    selectorCount: {
      baseline: baseline.selectorCount,
      current: current.selectorCount,
      pass: baseline.selectorCount === current.selectorCount,
    },
  };

  const warnings = [];
  if (!aux.formValues.pass) warnings.push("表单值不一致（辅助指标，默认不影响判定）");
  if (!aux.selectorCount.pass) {
    warnings.push(`DOM 节点数不一致：${baseline.selectorCount} → ${current.selectorCount}（辅助指标）`);
  }
  if (strictForms && !aux.formValues.pass) {
    reasons.push("表单值不一致（--strict-forms 已开启）");
  }

  const pass = textPass && controlsPass && (!strictForms || aux.formValues.pass);
  return {
    pass,
    text: {
      pass: textPass,
      baselineHash: baseline.textHash,
      currentHash: current.textHash,
      baselineLength: baseline.textLength,
      currentLength: current.textLength,
    },
    controls: {
      pass: controlsPass,
      strict: strictControls,
      baselineTotal: totalA,
      currentTotal: totalB,
      perType,
    },
    aux,
    warnings,
    reasons,
  };
}
