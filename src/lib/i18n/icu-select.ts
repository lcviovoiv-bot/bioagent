/**
 * 最小 ICU `select` 解析器 —— 只做 biomni 文案实际用到的那一支。
 *
 * biomni 的模型切换提示是 next-intl 的 ICU 文案：
 *
 *   "{from} is busy, so {to} {scope, select, session {…} other {…}}."
 *
 * bioagent 的 `t()` 只认 `{name}`（正则 `\{(\w+)\}`），遇到带逗号的 select 块
 * 匹配不上、会原样漏到界面上。所以这里单独解析一次。
 *
 * 刻意不做完整 ICU：不支持 `plural` / 嵌套 `select` / `number` 格式 / `#` 占位。
 * 遇到不认识的结构原样返回，宁可露出原文也不猜——biomni 现有 6 条文案都落在
 * 支持范围内（一层 select，选项文本里没有花括号）。
 */

type Vars = Record<string, string | number>;

/** `{var, select,` 的头部。只认 select，别的 ICU 类型不动。 */
const SELECT_HEAD = /^\{(\w+),\s*select,/;

/**
 * 解析一条 ICU select 文案。
 *
 * 未命中的分支回落到 `other`；连 `other` 都没有就渲染空串（ICU 语义）。
 * 选中的分支里若还有 `{name}` 占位，最后统一插值一次。
 */
export function formatSelect(template: string, vars: Vars = {}): string {
  let out = "";
  let i = 0;

  while (i < template.length) {
    if (template[i] !== "{") {
      out += template[i];
      i += 1;
      continue;
    }

    const head = SELECT_HEAD.exec(template.slice(i));
    if (!head) {
      // 普通 `{name}` 交给最后那次插值，这里原样搬运。
      out += template[i];
      i += 1;
      continue;
    }

    // 找到与这个 `{` 配对的 `}`，允许选项文本里出现花括号（按深度计）。
    let depth = 0;
    let end = i;
    for (; end < template.length; end += 1) {
      if (template[end] === "{") depth += 1;
      else if (template[end] === "}") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    if (depth !== 0) {
      // 不闭合：整段原样返回，别把后面的正文吞掉。
      out += template.slice(i);
      break;
    }

    const body = template.slice(i + head[0].length, end);
    const options = parseOptions(body);
    const key = String(vars[head[1]] ?? "other");
    out += options[key] ?? options.other ?? "";
    i = end + 1;
  }

  return interpolate(out, vars);
}

/**
 * 把 select 块体拆成 `选项名 → 文本`。
 *
 * 块体的形状是 `key {text}, key {text}, other {text}`，选项名是裸标识符，
 * 文本在花括号里且可能含逗号，所以不能按逗号切。
 */
function parseOptions(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  let i = 0;

  while (i < body.length) {
    while (i < body.length && /[\s,]/.test(body[i])) i += 1;
    if (i >= body.length) break;

    const name = /^[A-Za-z_]\w*/.exec(body.slice(i));
    if (!name) break;
    i += name[0].length;

    while (i < body.length && /\s/.test(body[i])) i += 1;
    if (body[i] !== "{") break;

    let depth = 0;
    let end = i;
    for (; end < body.length; end += 1) {
      if (body[end] === "{") depth += 1;
      else if (body[end] === "}") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    if (depth !== 0) break;

    out[name[0]] = body.slice(i + 1, end);
    i = end + 1;
  }

  return out;
}

function interpolate(text: string, vars: Vars): string {
  return text.replace(/\{(\w+)\}/g, (whole, name: string) =>
    vars[name] === undefined ? whole : String(vars[name]),
  );
}
