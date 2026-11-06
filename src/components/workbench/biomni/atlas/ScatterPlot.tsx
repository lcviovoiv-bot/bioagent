"use client";

/**
 * Shared 2x2 scatter for the captured Biomni app surfaces.
 *
 * The reference renderer draws an SVG (stripped from the sanitized DOM evidence), but the
 * capture keeps the point colour key and the styling hooks (.sc-axis, .sc-median, .sc-quad,
 * .sc-tick, .sc-label, ...), so this component rebuilds the same figure from the archived
 * column values. Positions are normalised 0..1; labels come from the captured target list.
 */

export type ScatterPoint = {
  name: string;
  /** 0..1, left to right. */
  x: number;
  /** 0..1, bottom to top. */
  y: number;
  /** Point colour category (therapeutic direction in the captured app). */
  category: "inhibit" | "activate" | "unclear" | "limited";
  /** Show the target name next to the dot (capture labels every point). */
  label?: boolean;
};

const CATEGORY_COLOR: Record<ScatterPoint["category"], string> = {
  inhibit: "rgb(0, 114, 178)",
  activate: "rgb(0, 158, 115)",
  unclear: "rgb(204, 121, 167)",
  limited: "rgb(183, 183, 176)",
};

export type ScatterAxis = {
  label: string;
  /** Tick values in axis units plus the 0..1 position of each tick. */
  ticks: { value: string; at: number }[];
};

function median(values: number[]): number {
  if (values.length === 0) return 0.5;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function ScatterPlot({
  points,
  xAxis,
  yAxis,
  xTitle,
  yTitle,
  quadrants,
  note,
  onSelect,
  onPointClick,
}: {
  points: ScatterPoint[];
  xAxis: ScatterAxis;
  yAxis: ScatterAxis;
  xTitle: string;
  yTitle: string;
  quadrants: [string, string, string, string];
  note?: string;
  onSelect?: (name: string) => void;
  onPointClick?: (name: string) => void;
}) {
  const select = onSelect ?? onPointClick;
  const W = 1000;
  const H = 620;
  const left = 78;
  const right = 26;
  const top = 24;
  const bottom = 54;
  const plotW = W - left - right;
  const plotH = H - top - bottom;
  const px = (value: number) => left + Math.min(1, Math.max(0, value)) * plotW;
  const py = (value: number) => top + (1 - Math.min(1, Math.max(0, value))) * plotH;
  const mx = median(points.map((p) => p.x));
  const my = median(points.map((p) => p.y));
  const [quadTL, quadTR, quadBL, quadBR] = quadrants;

  return (
    <div className="scatter-scroll">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        aria-label={`${yTitle} versus ${xTitle}`}
        preserveAspectRatio="xMinYMin meet"
      >
        {/* alternating quadrant bands */}
        <rect className="sc-band" x={left} y={top} width={plotW * mx} height={plotH * (1 - my)} />
        <rect className="sc-band alt" x={left + plotW * mx} y={top} width={plotW * (1 - mx)} height={plotH * (1 - my)} />
        <rect className="sc-band alt" x={left} y={top + plotH * (1 - my)} width={plotW * mx} height={plotH * my} />
        <rect className="sc-band" x={left + plotW * mx} y={top + plotH * (1 - my)} width={plotW * (1 - mx)} height={plotH * my} />

        {/* frame + median guides */}
        <line className="sc-axis" x1={left} y1={top + plotH} x2={left + plotW} y2={top + plotH} />
        <line className="sc-axis" x1={left} y1={top} x2={left} y2={top + plotH} />
        <line className="sc-median" x1={px(mx)} y1={top} x2={px(mx)} y2={top + plotH} />
        <line className="sc-median" x1={left} y1={py(my)} x2={left + plotW} y2={py(my)} />

        {/* quadrant corner captions, as in the capture */}
        <text className="sc-quad" x={left + 4} y={top + 12}>{quadTL}</text>
        <text className="sc-quad" x={left + plotW - 4} y={top + 12} textAnchor="end">{quadTR}</text>
        <text className="sc-quad" x={left + 4} y={top + plotH - 6}>{quadBL}</text>
        <text className="sc-quad" x={left + plotW - 4} y={top + plotH - 6} textAnchor="end">{quadBR}</text>

        {/* axis ticks */}
        {xAxis.ticks.map((tick) => (
          <g key={`xt-${tick.value}`}>
            <line className="sc-grid" x1={px(tick.at)} y1={top + plotH} x2={px(tick.at)} y2={top + plotH} />
            <text className="sc-tick" x={px(tick.at)} y={top + plotH + 16} textAnchor="middle">
              {tick.value}
            </text>
          </g>
        ))}
        {yAxis.ticks.map((tick) => (
          <g key={`yt-${tick.value}`}>
            <line className="sc-grid" x1={left} y1={py(tick.at)} x2={left} y2={py(tick.at)} />
            <text className="sc-tick" x={left - 10} y={py(tick.at) + 3} textAnchor="end">
              {tick.value}
            </text>
          </g>
        ))}

        {/* axis titles */}
        <text
          className="sc-axis-label"
          transform={`translate(20 ${top + plotH / 2}) rotate(-90)`}
          textAnchor="middle"
        >
          {yTitle} →
        </text>
        <text className="sc-axis-label" x={left + plotW} y={H - 12} textAnchor="end">
          {xTitle} →
        </text>

        {/* points */}
        {points.map((point, index) => {
          const cx = px(point.x);
          const cy = py(point.y);
          const anchorEnd = point.x > 0.86;
          return (
            <g
              key={point.name + "-" + index}
              className={onPointClick ? "sc-gate-pt" : "sc-pt"}
              role={select ? "button" : undefined}
              tabIndex={select ? 0 : undefined}
              aria-label={select ? "Open " + point.name + " details" : undefined}
              data-gene={onPointClick ? point.name : undefined}
              onClick={select ? () => select(point.name) : undefined}
              onKeyDown={
                select
                  ? (event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        select(point.name);
                      }
                    }
                  : undefined
              }
            >
              <circle
                cx={cx}
                cy={cy}
                r={3.4}
                fill={CATEGORY_COLOR[point.category]}
                stroke="rgba(42,38,34,.35)"
                strokeWidth={0.6}
              />
              {point.label !== false ? (
                <text
                  className="sc-label"
                  x={anchorEnd ? cx - 5 : cx + 5}
                  y={cy + 3}
                  textAnchor={anchorEnd ? "end" : "start"}
                >
                  {point.name}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      {note ? <div className="scatter-note">{note}</div> : null}
    </div>
  );
}
