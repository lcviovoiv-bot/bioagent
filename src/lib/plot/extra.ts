function xml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function wrap(inner: string, w: number, h: number): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <rect width="100%" height="100%" fill="#ffffff"/>
  ${inner}
</svg>`;
}

export function heatmapSvg(rowLabels: string[], colLabels: string[], matrix: number[][], title: string): string {
  const rows = Math.min(rowLabels.length, 30);
  const cols = Math.min(colLabels.length, 24);
  const cell = 16;
  const left = 92;
  const top = 36;
  const w = left + cols * cell + 24;
  const h = top + rows * cell + 36;
  let body = `<text x="${w / 2}" y="20" text-anchor="middle" font-size="14" font-family="sans-serif" fill="#0f172a">${xml(title)}</text>`;
  for (let i = 0; i < rows; i++) {
    const row = matrix[i];
    const m = row.reduce((a, b) => a + b, 0) / row.length;
    const sd = Math.sqrt(row.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, row.length - 1)) || 1;
    for (let j = 0; j < cols; j++) {
      const z = Math.max(-2, Math.min(2, (row[j] - m) / sd));
      const t = (z + 2) / 4;
      const r = Math.round(33 + (192 - 33) * t);
      const g = Math.round(102 + (57 - 102) * (t < 0.5 ? t * 2 : (1 - t) * 2));
      const b = Math.round(172 + (43 - 172) * t);
      body += `<rect x="${left + j * cell}" y="${top + i * cell}" width="${cell - 1}" height="${cell - 1}" fill="rgb(${r},${g},${b})"/>`;
    }
    body += `<text x="${left - 4}" y="${top + i * cell + 12}" text-anchor="end" font-size="9" font-family="sans-serif" fill="#0f172a">${xml(rowLabels[i])}</text>`;
  }
  return wrap(body, w, h);
}

export function kmSvg(
  series: { name: string; points: { time: number; survival: number }[] }[],
  title: string,
): string {
  const w = 640;
  const h = 420;
  const pad = 48;
  const maxT = Math.max(1, ...series.flatMap((s) => s.points.map((p) => p.time)));
  const sx = (t: number) => pad + (t / maxT) * (w - pad * 2);
  const sy = (y: number) => h - pad - y * (h - pad * 2);
  const colors = ["#1f6aa5", "#c0392b", "#1e8449", "#b9770e"];
  let body = `<text x="${w / 2}" y="24" text-anchor="middle" font-size="14" font-family="sans-serif">${xml(title)}</text>
    <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="#334155"/>
    <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${h - pad}" stroke="#334155"/>
    <text x="${w / 2}" y="${h - 12}" text-anchor="middle" font-size="12" font-family="sans-serif">time</text>
    <text x="16" y="${h / 2}" font-size="12" font-family="sans-serif" transform="rotate(-90 16 ${h / 2})">survival</text>`;
  series.forEach((s, idx) => {
    const color = colors[idx % colors.length];
    let d = "";
    for (const point of s.points) {
      d += `${d ? "L" : "M"}${sx(point.time).toFixed(1)},${sy(point.survival).toFixed(1)} `;
    }
    body += `<path d="${d}" fill="none" stroke="${color}" stroke-width="2"/>`;
    body += `<text x="${w - pad - 120}" y="${pad + 16 + idx * 16}" font-size="12" font-family="sans-serif" fill="${color}">${xml(s.name)}</text>`;
  });
  return wrap(body, w, h);
}

export function boxSvg(groups: { name: string; values: number[] }[], title: string): string {
  const w = 640;
  const h = 420;
  const pad = 48;
  const all = groups.flatMap((g) => g.values);
  const min = Math.min(...all);
  const max = Math.max(...all, min + 1);
  const sy = (v: number) => h - pad - ((v - min) / (max - min)) * (h - pad * 2);
  const bw = (w - pad * 2) / Math.max(1, groups.length);
  let body = `<text x="${w / 2}" y="24" text-anchor="middle" font-size="14" font-family="sans-serif">${xml(title)}</text>
    <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${h - pad}" stroke="#334155"/>`;
  groups.forEach((g, i) => {
    const sorted = g.values.slice().sort((a, b) => a - b);
    const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))];
    const x = pad + i * bw + bw / 2;
    body += `<line x1="${x}" y1="${sy(sorted[0])}" x2="${x}" y2="${sy(sorted[sorted.length - 1])}" stroke="#334155"/>
      <rect x="${x - 16}" y="${sy(q(0.75))}" width="32" height="${Math.max(1, sy(q(0.25)) - sy(q(0.75)))}" fill="#d6e6f5" stroke="#1f6aa5"/>
      <line x1="${x - 16}" y1="${sy(q(0.5))}" x2="${x + 16}" y2="${sy(q(0.5))}" stroke="#c0392b"/>
      <text x="${x}" y="${h - pad + 16}" text-anchor="middle" font-size="11" font-family="sans-serif">${xml(g.name)}</text>`;
  });
  return wrap(body, w, h);
}

export function pcaSvg(scores: number[][], labels: string[], title: string): string {
  const w = 640;
  const h = 420;
  const pad = 48;
  const xs = scores.map((s) => s[0]);
  const ys = scores.map((s) => s[1] ?? 0);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs, minX + 1);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys, minY + 1);
  const sx = (v: number) => pad + ((v - minX) / (maxX - minX)) * (w - pad * 2);
  const sy = (v: number) => h - pad - ((v - minY) / (maxY - minY)) * (h - pad * 2);
  const colors = ["#1f6aa5", "#c0392b", "#1e8449", "#b9770e", "#6c3483", "#1a5276"];
  const groups = [...new Set(labels)];
  const dots = scores
    .map((s, i) => {
      const color = colors[Math.max(0, groups.indexOf(labels[i])) % colors.length];
      return `<circle cx="${sx(s[0]).toFixed(1)}" cy="${sy(s[1] ?? 0).toFixed(1)}" r="3.2" fill="${color}" opacity="0.85"/>`;
    })
    .join("");
  return wrap(
    `<text x="${w / 2}" y="24" text-anchor="middle" font-size="14" font-family="sans-serif">${xml(title)}</text>
     <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="#334155"/>
     <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${h - pad}" stroke="#334155"/>
     <text x="${w / 2}" y="${h - 12}" text-anchor="middle" font-size="12" font-family="sans-serif">PC1</text>
     <text x="16" y="${h / 2}" font-size="12" font-family="sans-serif" transform="rotate(-90 16 ${h / 2})">PC2</text>
     ${dots}`,
    w,
    h,
  );
}
