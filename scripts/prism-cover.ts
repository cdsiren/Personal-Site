// One-off generator for the Prism cover image: reads the venue books once, draws an SVG and,
// through headless Chrome, a PNG. Not used by the site at runtime. Usage: npx -y tsx scripts/prism-cover.ts <out-dir>
// Writes <out-dir>/prism-cover.svg, prism-cover.html and prism-cover.png.

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { drawBooks } from './prism/depthSvg';
import { readBooks } from './prism/venues';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const W = 2000;

async function main() {
  const out = resolve(process.argv[2] ?? 'out');
  mkdirSync(out, { recursive: true });
  const snap = await readBooks();
  for (const p of snap.pools) {
    console.log(p.pool, 'fair', p.fair, 'dispersion bp', p.dispersionBps?.toFixed(2), 'venues', p.venues.map((v) => `${v.venue}${v.outlier ? '!' : ''}`).join(','));
  }
  if (snap.errors.length) console.warn('symbol errors:', snap.errors);
  const when = new Date(snap.at).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const svg = drawBooks(snap, {
    width: W,
    panel: 380,
    font: 26,
    background: true,
    title: 'Prism · the stablecoin books it quotes against',
    caption: `Cumulative depth within ±25 bp of the composite fair value, Coinbase · Kraken · OKX public books, ${when}.`,
  });
  const h = Number(/height="(\d+(?:\.\d+)?)"/.exec(svg)![1]);
  const html = `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Inter+Tight:wght@300;400&display=swap" rel="stylesheet">
<style>html,body{margin:0;background:#fff}svg{display:block}</style></head><body>${svg}
<script>document.fonts.ready.then(()=>{document.title='ready'})</script></body></html>`;
  writeFileSync(`${out}/prism-cover.svg`, svg);
  writeFileSync(`${out}/prism-cover.html`, html);
  execFileSync(CHROME, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
    '--virtual-time-budget=4000',
    `--screenshot=${out}/prism-cover.png`, `--window-size=${W},${Math.ceil(h)}`, `file://${out}/prism-cover.html`,
  ], { stdio: 'ignore' });
  console.log('wrote', `${out}/prism-cover.png`, `${W}x${Math.ceil(h)}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
