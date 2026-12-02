// Dependency-free SVG pie/donut chart (works offline and prints cleanly).
import { esc } from './util.js';

export const COLORS = ['#7a1f1f', '#d99a2b', '#1f4d45', '#b5562e', '#3f4f8c', '#8a6d3b', '#2f7a6d', '#6b2d5c', '#c9b48a'];

export function pieSvg(slices, size = 220) {
  const total = slices.reduce((s, x) => s + x.value, 0);
  if (!total) return '';
  const c = size / 2;
  const R = c - 4;
  const r0 = R * 0.55;
  let a = -Math.PI / 2;
  const pt = (ang, rad) => (c + rad * Math.cos(ang)).toFixed(2) + ',' + (c + rad * Math.sin(ang)).toFixed(2);
  const paths = slices.map((s) => {
    const ang = (s.value / total) * Math.PI * 2;
    if (ang >= Math.PI * 2 - 1e-6) return `<circle cx="${c}" cy="${c}" r="${R}" fill="${s.color}"><title>${esc(s.label)}</title></circle>`;
    const start = a; a += ang;
    const large = ang > Math.PI ? 1 : 0;
    return `<path d="M${c},${c} L${pt(start, R)} A${R},${R} 0 ${large} 1 ${pt(a, R)} Z" fill="${s.color}" stroke="#fff" stroke-width="1.5"><title>${esc(s.label)}: ${Math.round((s.value / total) * 100)}%</title></path>`;
  }).join('');
  return `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="Top-selling items pie chart">${paths}<circle cx="${c}" cy="${c}" r="${r0}" fill="#fff"/></svg>`;
}

export function pieSlices(r, metric) {
  const key = metric === 'revenue' ? 'revenue' : 'qty';
  const sorted = r.items.slice().sort((a, b) => b[key] - a[key]);
  const top = sorted.slice(0, 8).map((x, i) => ({ label: x.name, value: x[key], color: COLORS[i] }));
  const rest = sorted.slice(8).reduce((s, x) => s + x[key], 0);
  if (rest > 0) top.push({ label: 'Others', value: rest, color: COLORS[8] });
  return top.filter((s) => s.value > 0);
}
