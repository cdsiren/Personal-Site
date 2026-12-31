// Draws the three pool books as one SVG string: cumulative depth either side of the composite
// fair value, in the site's idiom (thin black hairlines on white, orange for the live mark).
// Used only by scripts/prism-cover.ts.

import type { PoolBook, BookSnapshot, Level } from './venues';
import { WINDOW_BPS } from './venues';

export interface DrawOptions {
  width?: number;
  /** Height of one pool panel. */
  panel?: number;
  /** Base font size; everything scales from it. */
  font?: number;
  /** Title line above the panels; omit for none. */
  title?: string;
  /** Caption under the panels; omit for none. */
  caption?: string;
  /** Draw a white background rectangle (for the rendered image). */
  background?: boolean;
}

const INK = '#000';
const RULE = '#000';
const FAINT = '#9a9a9a';
const FILL = '#ededed';
const LIVE = '#fb923c'; // tailwind orange-400, the site's hover colour

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const f5 = (n: number | null) => (n == null ? '—' : n.toFixed(5));
const bps = (n: number | null) => (n == null ? '—' : `${n.toFixed(n < 10 ? 2 : 1)} bp`);
const usd = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)}m` : n >= 1e3 ? `$${Math.round(n / 1e3)}k` : `$${Math.round(n)}`);

/** Cumulative quantity by distance from fair in bp, best level first, sorted by distance. */
function cumulative(levels: Level[], fair: number, sign: 1 | -1): Array<{ bp: number; cum: number }> {
  const out: Array<{ bp: number; cum: number }> = [];
  let cum = 0;
  for (const l of levels) {
    cum += l.qty * l.price;
    out.push({ bp: (sign * (l.price - fair) * 10_000) / fair, cum });
  }
  return out;
}

function panel(book: PoolBook, x: number, y: number, w: number, h: number, font: number): string {
  const left = x + font * 7.5;      // room for the y labels
  const right = x + w;
  const top = y + font * 2.2;
  const base = y + h - font * 2.2;  // x axis
  const plotW = right - left;
  const plotH = base - top;
  const mid = left + plotW / 2;
  const sx = (bp: number) => mid + (bp / WINDOW_BPS) * (plotW / 2);

  let g = '';
  g += `<text x="${x}" y="${y + font * 1.1}" font-size="${font * 1.15}" font-weight="400" fill="${INK}">${esc(book.pool)}</text>`;
  const venues = book.venues
    .map((v) => (v.outlier ? `${v.venue} dropped` : `${v.venue} ${bps(v.spreadBps)}`))
    .join('  ·  ') || 'no venues';
  const head = book.fair == null
    ? `fair —  ·  fewer than two venues agree  ·  ${venues}`
    : `fair ${f5(book.fair)}  ·  venues within ${bps(book.dispersionBps)}  ·  ${venues}`;
  g += `<text x="${right}" y="${y + font * 1.1}" font-size="${font * 0.9}" text-anchor="end" fill="${INK}">${esc(head)}</text>`;

  // Frame and bp ticks.
  g += `<line x1="${left}" x2="${right}" y1="${base + 0.5}" y2="${base + 0.5}" stroke="${RULE}" stroke-width="1"/>`;
  for (const t of [-WINDOW_BPS, -WINDOW_BPS / 2, 0, WINDOW_BPS / 2, WINDOW_BPS]) {
    const tx = sx(t);
    g += `<line x1="${tx}" x2="${tx}" y1="${base}" y2="${base + font * 0.4}" stroke="${RULE}" stroke-width="1"/>`;
    g += `<text x="${tx}" y="${base + font * 1.5}" font-size="${font * 0.8}" text-anchor="middle" fill="${INK}">${t > 0 ? '+' : ''}${t} bp</text>`;
  }

  if (book.fair == null) {
    g += `<text x="${mid}" y="${top + plotH / 2}" font-size="${font * 0.9}" text-anchor="middle" fill="${FAINT}">no composite</text>`;
    return g;
  }

  const bidsC = cumulative(book.bids, book.fair, -1);
  const asksC = cumulative(book.asks, book.fair, 1);
  const maxCum = Math.max(1, ...bidsC.map((p) => p.cum), ...asksC.map((p) => p.cum));
  const sy = (cum: number) => base - (cum / maxCum) * plotH;

  // y guides at half and full depth.
  for (const frac of [0.5, 1]) {
    const gy = sy(maxCum * frac);
    g += `<line x1="${left}" x2="${right}" y1="${gy + 0.5}" y2="${gy + 0.5}" stroke="${FAINT}" stroke-width="0.5" stroke-dasharray="2 4"/>`;
    g += `<text x="${left - font * 0.6}" y="${gy + font * 0.35}" font-size="${font * 0.8}" text-anchor="end" fill="${INK}">${usd(maxCum * frac)}</text>`;
  }

  // Step curves: each side walks away from fair as cumulative notional grows.
  const step = (pts: Array<{ bp: number; cum: number }>, sign: 1 | -1) => {
    if (!pts.length) return { line: '', area: '' };
    let d = `M ${sx(0)} ${base}`;
    let prevY = base;
    for (const p of pts) {
      const px = sx(sign * Math.min(p.bp, WINDOW_BPS));
      d += ` L ${px} ${prevY} L ${px} ${sy(p.cum)}`;
      prevY = sy(p.cum);
    }
    const endX = sx(sign * WINDOW_BPS);
    d += ` L ${endX} ${prevY}`;
    return { line: d, area: `${d} L ${endX} ${base} Z` };
  };
  const b = step(bidsC, -1);
  const a = step(asksC, 1);
  g += `<path d="${b.area}" fill="${FILL}"/><path d="${a.area}" fill="${FILL}"/>`;
  g += `<path d="${b.line}" fill="none" stroke="${INK}" stroke-width="1.25"/>`;
  g += `<path d="${a.line}" fill="none" stroke="${INK}" stroke-width="1.25"/>`;

  // Fair as the live mark.
  g += `<line x1="${mid}" x2="${mid}" y1="${top - font * 0.3}" y2="${base}" stroke="${LIVE}" stroke-width="2"/>`;
  g += `<text x="${mid}" y="${base + font * 2.3}" font-size="${font * 0.8}" text-anchor="middle" fill="${LIVE}">fair</text>`;

  // Each contributing venue's microprice as a labelled tick along the top of the plot.
  const kept = book.venues.filter((v) => !v.outlier).sort((p, q) => p.micro - q.micro);
  kept.forEach((v, i) => {
    const vx = sx(((v.micro - book.fair!) * 10_000) / book.fair!);
    const vy = top + font * 0.4;
    g += `<line x1="${vx}" x2="${vx}" y1="${vy}" y2="${base}" stroke="${FAINT}" stroke-width="0.5"/>`;
    g += `<circle cx="${vx}" cy="${vy}" r="${font * 0.18}" fill="${INK}"/>`;
    const anchor = vx < mid ? 'end' : 'start';
    const dx = vx < mid ? -font * 0.4 : font * 0.4;
    g += `<text x="${vx + dx}" y="${vy + font * 0.3 + (i % 2) * font * 0.9}" font-size="${font * 0.75}" text-anchor="${anchor}" fill="${INK}">${esc(v.venue)} ${f5(v.micro)}</text>`;
  });
  return g;
}

export function drawBooks(snap: BookSnapshot, opts: DrawOptions = {}): string {
  const width = opts.width ?? 1200;
  const panelH = opts.panel ?? 220;
  const font = opts.font ?? 14;
  const pad = font * 1.5;
  const titleH = opts.title ? font * 3 : 0;
  const captionH = opts.caption ? font * 3 : 0;
  const gap = font * 1.2;
  const height = pad * 2 + titleH + snap.pools.length * panelH + (snap.pools.length - 1) * gap + captionH;
  const inner = width - pad * 2;

  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="'Inter Tight', 'Helvetica Neue', Helvetica, Arial, sans-serif" font-weight="300">`;
  if (opts.background) s += `<rect width="${width}" height="${height}" fill="#fff"/>`;
  let y = pad;
  if (opts.title) {
    s += `<text x="${pad}" y="${y + font * 1.6}" font-size="${font * 1.6}" font-weight="300" fill="${INK}">${esc(opts.title)}</text>`;
    y += titleH;
  }
  snap.pools.forEach((book, i) => {
    s += panel(book, pad, y + i * (panelH + gap), inner, panelH, font);
  });
  if (opts.caption) {
    const cy = y + snap.pools.length * panelH + (snap.pools.length - 1) * gap + font * 2.2;
    s += `<text x="${pad}" y="${cy}" font-size="${font * 0.9}" fill="${INK}">${esc(opts.caption)}</text>`;
  }
  s += '</svg>';
  return s;
}
