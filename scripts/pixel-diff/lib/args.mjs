/**
 * 极简 CLI 参数解析（无第三方依赖）。
 *
 * 约定：
 *   --flag                 布尔开关
 *   --key value | --key=value
 *   --list a --list b      可重复参数 -> 数组
 *   --number 30            数字参数
 *
 * spec 用于校验：未声明的参数一律报错，避免拼错参数后被静默忽略。
 */

const BOOLEAN_TRUE = new Set(["true", "1", "yes", "on"]);
const BOOLEAN_FALSE = new Set(["false", "0", "no", "off"]);

export function parseArgs(argv, spec = {}) {
  const out = { _: [] };
  const unknown = [];
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--") {
      out._.push(...argv.slice(i + 1));
      break;
    }
    if (!token.startsWith("--")) {
      out._.push(token);
      continue;
    }

    let key = token.slice(2);
    let value;
    const eq = key.indexOf("=");
    if (eq !== -1) {
      value = key.slice(eq + 1);
      key = key.slice(0, eq);
    }

    const def = spec[key];
    if (!def) {
      unknown.push(key);
      continue;
    }

    if (def.type === "boolean" || def.type === undefined) {
      if (value === undefined) {
        out[key] = true;
      } else if (BOOLEAN_TRUE.has(value.toLowerCase())) {
        out[key] = true;
      } else if (BOOLEAN_FALSE.has(value.toLowerCase())) {
        out[key] = false;
      } else {
        throw new Error(`参数 --${key} 只接受 true/false，收到：${value}`);
      }
      continue;
    }

    if (value === undefined) {
      value = argv[++i];
      if (value === undefined) throw new Error(`参数 --${key} 缺少取值`);
    }

    if (def.type === "number") {
      const num = Number(value);
      if (!Number.isFinite(num)) throw new Error(`参数 --${key} 需要数字，收到：${value}`);
      out[key] = num;
    } else if (def.type === "list") {
      if (!Array.isArray(out[key])) out[key] = [];
      out[key].push(value);
    } else {
      out[key] = value;
    }
  }

  if (unknown.length) {
    throw new Error(`未知参数：${unknown.map((k) => `--${k}`).join(", ")}（用 --help 查看支持的参数）`);
  }
  return out;
}

export function getString(args, key, fallback) {
  const value = args[key];
  return typeof value === "string" ? value : fallback;
}

export function getNumber(args, key, fallback) {
  return typeof args[key] === "number" ? args[key] : fallback;
}

export function getBoolean(args, key, fallback) {
  return typeof args[key] === "boolean" ? args[key] : fallback;
}

export function getList(args, key) {
  return Array.isArray(args[key]) ? args[key] : [];
}

export function helpRequested(args) {
  return args.help === true || args.h === true;
}
