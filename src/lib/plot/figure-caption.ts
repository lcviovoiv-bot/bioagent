/**
 * 图注（figure caption）排版 —— 纯函数，不碰 DOM。
 *
 * 实测报告里「编辑图注」只有一个铅笔 + 侧栏提示，选中不到图形就没有任何可写
 * 控件；图注本身没有落点。这里给出可测的排版计划：给定图幅与文字，算出字号、
 * 行高、按图幅宽度折行后的行数组，以及需要给 viewBox 追加的高度。真实写 DOM
 * 的部分在 `svg-figure-edit`（客户端 SVG 工具层），两边共用同一份计划，避免「预览里
 * 换行和导出后不一致」。
 */

/** 图注元素上的标记属性；读写都以它为准，不猜结构。 */
export const FIGURE_CAPTION_MARK = "data-bio-figure-caption";

/** 图注自动折行的字号占比（相对图幅高度）与上下限。 */
export const CAPTION_FONT_RATIO = 0.024;
export const CAPTION_MIN_FONT = 6;
export const CAPTION_MAX_FONT = 18;
export const CAPTION_LINE_HEIGHT_RATIO = 1.5;

export type CaptionPlan = {
  /** 折行后的每一行（已去掉首尾空白，不含空行）。 */
  lines: string[];
  fontSize: number;
  lineHeight: number;
  /** 图注块左右/上下的留白。 */
  pad: number;
  /** 图注块整体高度，也就是 viewBox 需要增加的高度。 */
  extraHeight: number;
};

const CJK =
  /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/;
const WORD_CHAR = /[A-Za-z0-9\u00c0-\u024f'’\-]/;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * 单个字符的近似宽度（单位：fontSize 的倍数）。
 * 这是估算而不是度量：SVG 里 `getComputedTextLength()` 需要已挂载的节点，
 * 而图注要在写进 DOM 之前就决定折行，所以两边用同一套估算法保证一致。
 */
export function captionCharWidth(ch: string, fontSize: number): number {
  if (ch === "\t") return fontSize * 1.2;
  if (ch === " ") return fontSize * 0.3;
  if (CJK.test(ch)) return fontSize;
  if (/[.,;:!|'’\-]/.test(ch)) return fontSize * 0.3;
  if (/[A-Z]/.test(ch)) return fontSize * 0.66;
  if (/[ilj]/.test(ch)) return fontSize * 0.26;
  return fontSize * 0.54;
}

export function measureCaptionLine(text: string, fontSize: number): number {
  let width = 0;
  for (const ch of text) width += captionCharWidth(ch, fontSize);
  return round2(width);
}

/**
 * 按最大宽度折行：
 * - `\n` 是硬换行，原样保留
 * - 拉丁串优先在空格处断开，避免把 `FDR` 拆成 `F`/`DR`
 * - CJK 逐字断行（中文本来就没有空格分词）
 */
export function wrapCaption(text: string, maxWidth: number, fontSize: number): string[] {
  const limit = Math.max(fontSize, maxWidth);
  const out: string[] = [];
  for (const paragraph of text.replace(/\r\n?/g, "\n").split("\n")) {
    const chars = [...paragraph];
    let line = "";
    let width = 0;
    let breakAt = -1;
    for (const ch of chars) {
      const w = captionCharWidth(ch, fontSize);
      if (line !== "" && width + w > limit) {
        const wordBoundary = breakAt > 0 && WORD_CHAR.test(line[breakAt - 1] ?? "");
        if (wordBoundary) {
          const head = line.slice(0, breakAt).trimEnd();
          const tail = line.slice(breakAt + 1);
          if (head) out.push(head);
          else out.push(line.trimEnd());
          line = tail + ch;
          width = measureCaptionLine(tail, fontSize) + w;
        } else {
          out.push(line.trimEnd());
          line = ch;
          width = w;
        }
        breakAt = line.lastIndexOf(" ");
        continue;
      }
      line += ch;
      width += w;
      if (ch === " ") breakAt = line.length - 1;
    }
    out.push(line.trimEnd());
  }
  const cleaned = out.map((line) => line.trim()).filter((line) => line !== "");
  // 至少一行：上游已保证 text 非空，这里只是兜住「全是空白」的边角。
  return cleaned.length ? cleaned : [text.replace(/\s+/g, " ").trim()];
}

/**
 * 生成图注排版计划。空图注返回 `null` —— 调用方据此把图注整块移除并复原高度。
 */
export function planFigureCaption(
  caption: string,
  box: { width: number; height: number },
  options: { fontRatio?: number; minFontSize?: number; maxFontSize?: number } = {},
): CaptionPlan | null {
  const text = caption.replace(/\r\n?/g, "\n").trim();
  if (!text) return null;
  const width = box.width > 0 ? box.width : 640;
  const height = box.height > 0 ? box.height : 480;
  const ratio = options.fontRatio ?? CAPTION_FONT_RATIO;
  const min = options.minFontSize ?? CAPTION_MIN_FONT;
  const max = options.maxFontSize ?? CAPTION_MAX_FONT;
  const fontSize = round2(Math.min(max, Math.max(min, height * ratio)));
  const lineHeight = round2(fontSize * CAPTION_LINE_HEIGHT_RATIO);
  const pad = round2(fontSize * 0.9);
  const maxWidth = Math.max(fontSize * 4, width - pad * 2 - fontSize);
  const lines = wrapCaption(text, maxWidth, fontSize);
  const extraHeight = round2(lines.length * lineHeight + pad * 2);
  return { lines, fontSize, lineHeight, pad, extraHeight };
}
