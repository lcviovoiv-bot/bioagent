/**
 * 抓取计划（plan）校验 / 归一化。
 *
 * plan 结构：
 * {
 *   "schemaVersion": 1,
 *   "name": "smoke",
 *   "baseUrl": "https://example.com",
 *   "viewports": [{ "name": "desktop-1680x1050", "width": 1680, "height": 1050, "mobile": false }],
 *   "states": [{
 *     "name": "default-home",              // 必填，[a-z0-9][a-z0-9._-]*，同时作为文件名
 *     "path": "/",                          // path 与 url 二选一
 *     "url": "https://...",                // 绝对地址，优先于 path
 *     "waitMs": 2000,                       // 动作执行完后的额外等待
 *     "maskSelectors": [".timestamp"],      // 动态内容遮罩（截图前隐藏，DOM 指标剔除）
 *     "viewports": ["desktop-1680x1050"],   // 可选：限定在哪些视口跑
 *     "actions": [                          // 可选：打开目标状态的动作序列
 *       { "type": "click", "selector": "[data-testid=\"...\"]" }
 *     ]
 *   }]
 * }
 *
 * 动作类型（全部使用 CSS selector，不支持 text= 或 XPath）：
 *   click {selector} / hover {selector} / fill {selector,value} / select {selector,value}
 *   press {key, modifiers?} / wait {ms} / waitFor {selector,timeoutMs?} / scroll {y|selector}
 *   evaluate {script}（逃生通道，慎用：会破坏可重复性）
 */

export const DEFAULT_VIEWPORTS = [
  { name: "desktop-1680x1050", width: 1680, height: 1050, mobile: false },
  { name: "mobile-390x844", width: 390, height: 844, mobile: false },
];

const STATE_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

const ACTION_REQUIRED_FIELDS = {
  click: ["selector"],
  hover: ["selector"],
  fill: ["selector", "value"],
  select: ["selector", "value"],
  press: ["key"],
  wait: ["ms"],
  waitFor: ["selector"],
  scroll: ["y"],
  evaluate: ["script"],
};

const ACTION_OPTIONAL_FIELDS = {
  click: ["timeoutMs", "afterMs"],
  hover: ["timeoutMs", "afterMs"],
  fill: ["timeoutMs", "afterMs"],
  select: ["timeoutMs", "afterMs"],
  press: ["modifiers", "afterMs"],
  wait: [],
  waitFor: ["timeoutMs"],
  scroll: ["selector", "afterMs"],
  evaluate: ["afterMs"],
};

export class PlanValidationError extends Error {
  constructor(issues) {
    super(`抓取计划校验失败（${issues.length} 处）：\n- ${issues.join("\n- ")}`);
    this.name = "PlanValidationError";
    this.issues = issues;
  }
}

export function parseViewportSpec(spec) {
  // 支持 "1680x1050" 或 "desktop=1680x1050"
  let name = "";
  let body = spec;
  const eq = spec.indexOf("=");
  if (eq !== -1) {
    name = spec.slice(0, eq).trim();
    body = spec.slice(eq + 1).trim();
  }
  const match = /^(\d+)x(\d+)$/.exec(body.trim());
  if (!match) throw new Error(`视口格式错误：${spec}（应为 1680x1050 或 name=1680x1050）`);
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (width <= 0 || height <= 0) throw new Error(`视口尺寸非法：${spec}`);
  return {
    name: name || `${width}x${height}`,
    width,
    height,
    mobile: false,
  };
}

function validateViewport(viewport, index, issues) {
  const label = `viewports[${index}]`;
  if (!viewport || typeof viewport !== "object" || Array.isArray(viewport)) {
    issues.push(`${label} 必须是对象`);
    return null;
  }
  const name = typeof viewport.name === "string" ? viewport.name.trim() : "";
  if (!STATE_NAME_PATTERN.test(name)) {
    issues.push(`${label}.name 非法：${JSON.stringify(viewport.name)}（需匹配 ${STATE_NAME_PATTERN}）`);
  }
  const width = viewport.width;
  const height = viewport.height;
  if (!Number.isInteger(width) || width <= 0) issues.push(`${label}.width 必须是正整数`);
  if (!Number.isInteger(height) || height <= 0) issues.push(`${label}.height 必须是正整数`);
  const mobile = viewport.mobile === true;
  return { name, width, height, mobile };
}

function validateAction(action, stateLabel, index, issues) {
  const label = `${stateLabel}.actions[${index}]`;
  if (!action || typeof action !== "object" || Array.isArray(action)) {
    issues.push(`${label} 必须是对象`);
    return null;
  }
  const type = action.type;
  const required = ACTION_REQUIRED_FIELDS[type];
  if (!required) {
    issues.push(`${label}.type 不支持：${JSON.stringify(type)}（支持：${Object.keys(ACTION_REQUIRED_FIELDS).join(", ")}）`);
    return null;
  }
  for (const field of required) {
    const value = action[field];
    if (value === undefined || value === null || value === "") {
      issues.push(`${label} 缺少字段 ${field}`);
    } else if ((field === "selector" || field === "script" || field === "key") && typeof value !== "string") {
      issues.push(`${label}.${field} 必须是字符串`);
    } else if (field === "ms" && (!Number.isFinite(Number(value)) || Number(value) < 0)) {
      issues.push(`${label}.ms 必须是 >=0 的数字`);
    } else if (field === "y" && !Number.isFinite(Number(value))) {
      issues.push(`${label}.y 必须是数字`);
    }
  }
  if (type === "press" && Array.isArray(action.modifiers)) {
    const allowed = new Set(["Alt", "Control", "Meta", "Shift"]);
    for (const modifier of action.modifiers) {
      if (!allowed.has(modifier)) issues.push(`${label}.modifiers 含不支持的值：${modifier}`);
    }
  }
  const normalized = { ...action };
  for (const field of required) {
    if (field === "ms" || field === "y") normalized[field] = Number(action[field]);
    else if (field === "value") normalized[field] = String(action[field]);
  }
  const known = new Set([...required, ...(ACTION_OPTIONAL_FIELDS[type] || []), "type"]);
  for (const key of Object.keys(action)) {
    if (!known.has(key)) issues.push(`${label} 含未知字段 ${key}`);
  }
  return normalized;
}

function validateState(state, index, issues) {
  const label = `states[${index}]`;
  if (!state || typeof state !== "object" || Array.isArray(state)) {
    issues.push(`${label} 必须是对象`);
    return null;
  }
  const name = typeof state.name === "string" ? state.name.trim() : "";
  if (!STATE_NAME_PATTERN.test(name)) {
    issues.push(`${label}.name 非法：${JSON.stringify(state.name)}（需匹配 ${STATE_NAME_PATTERN}）`);
  }
  const hasPath = typeof state.path === "string" && state.path.length > 0;
  const hasUrl = typeof state.url === "string" && state.url.length > 0;
  if (!hasPath && !hasUrl) issues.push(`${label} 必须提供 path 或 url`);
  if (hasUrl) {
    try {
      new URL(state.url);
    } catch {
      issues.push(`${label}.url 不是合法绝对地址：${state.url}`);
    }
  }

  const waitMs = state.waitMs === undefined ? 2000 : Number(state.waitMs);
  if (!Number.isFinite(waitMs) || waitMs < 0) issues.push(`${label}.waitMs 必须是 >=0 的数字`);
  const settleMs = state.settleMs === undefined ? undefined : Number(state.settleMs);
  if (settleMs !== undefined && (!Number.isFinite(settleMs) || settleMs < 0)) {
    issues.push(`${label}.settleMs 必须是 >=0 的数字`);
  }

  const maskSelectors = state.maskSelectors === undefined ? [] : state.maskSelectors;
  if (!Array.isArray(maskSelectors) || maskSelectors.some((s) => typeof s !== "string" || !s.trim())) {
    issues.push(`${label}.maskSelectors 必须是非空字符串数组`);
  }

  const viewports = state.viewports === undefined ? undefined : state.viewports;
  if (viewports !== undefined && (!Array.isArray(viewports) || viewports.some((v) => typeof v !== "string"))) {
    issues.push(`${label}.viewports 必须是字符串数组`);
  }

  const actions = state.actions === undefined ? [] : state.actions;
  if (!Array.isArray(actions)) {
    issues.push(`${label}.actions 必须是数组`);
  }
  const normalizedActions = Array.isArray(actions)
    ? actions.map((action, actionIndex) => validateAction(action, label, actionIndex, issues)).filter(Boolean)
    : [];

  return {
    name,
    path: hasPath ? state.path : undefined,
    url: hasUrl ? state.url : undefined,
    waitMs,
    settleMs,
    maskSelectors: Array.isArray(maskSelectors) ? maskSelectors : [],
    viewports,
    actions: normalizedActions,
  };
}

/**
 * @param {object} raw 从 JSON 文件读出的计划
 * @param {{baseUrl?:string}} options baseUrl 运行时覆盖
 * @returns {object} 归一化后的计划
 */
export function validatePlan(raw, { baseUrl } = {}) {
  const issues = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new PlanValidationError(["计划根节点必须是对象"]);
  }
  if (raw.schemaVersion !== undefined && raw.schemaVersion !== 1) {
    issues.push(`schemaVersion 只支持 1，收到 ${raw.schemaVersion}`);
  }

  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : "unnamed";
  const effectiveBaseUrl = baseUrl || raw.baseUrl;
  const states = Array.isArray(raw.states) ? raw.states : [];
  if (!Array.isArray(raw.states) || states.length === 0) issues.push("states 必须是非空数组");

  let viewports = DEFAULT_VIEWPORTS;
  if (raw.viewports !== undefined) {
    if (!Array.isArray(raw.viewports) || raw.viewports.length === 0) {
      issues.push("viewports 必须是非空数组");
      viewports = [];
    } else {
      viewports = raw.viewports.map((viewport, index) => validateViewport(viewport, index, issues)).filter(Boolean);
    }
  }

  const viewportNames = new Set(viewports.map((viewport) => viewport.name));
  if (viewportNames.size !== viewports.length) issues.push("viewports.name 不能重复");

  const normalizedStates = states.map((state, index) => validateState(state, index, issues)).filter(Boolean);
  const stateNames = new Set();
  for (const state of normalizedStates) {
    if (stateNames.has(state.name)) issues.push(`states.name 重复：${state.name}`);
    stateNames.add(state.name);
    for (const viewportName of state.viewports || []) {
      if (!viewportNames.has(viewportName)) issues.push(`state ${state.name} 引用了不存在的视口：${viewportName}`);
    }
  }

  if (!effectiveBaseUrl) {
    const hasAbsoluteUrlForEveryState = normalizedStates.every((state) => Boolean(state.url));
    if (!hasAbsoluteUrlForEveryState) {
      issues.push("缺少 baseUrl，且存在只有 path 的 state（无法拼出完整 URL）");
    }
  } else {
    try {
      new URL(effectiveBaseUrl);
    } catch {
      issues.push(`baseUrl 不是合法绝对地址：${effectiveBaseUrl}`);
    }
  }

  if (issues.length) throw new PlanValidationError(issues);

  return {
    schemaVersion: 1,
    name,
    baseUrl: effectiveBaseUrl,
    viewports,
    states: normalizedStates,
  };
}

/**
 * 把 state 解析成绝对 URL。state.url 优先，其次 baseUrl + path。
 */
export function resolveStateUrl(plan, state) {
  if (state.url) return state.url;
  const base = String(plan.baseUrl || "").replace(/\/+$/, "");
  const path = String(state.path || "/");
  return `${base}${path.startsWith("/") ? "" : "/"}${path}`;
}

/**
 * 过滤出某个视口要跑的 state。
 */
export function statesForViewport(plan, viewport) {
  return plan.states.filter((state) => !state.viewports || state.viewports.includes(viewport.name));
}
