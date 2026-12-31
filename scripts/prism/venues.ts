// The venue books behind Prism's fair value, read over the venues' public REST depth
// endpoints and composed the way the engine composes them (prism-engine,
// crates/engine-strategy/src/fair.rs): one microprice vote per venue, the median as anchor,
// venues more than `OUTLIER_BPS` from it dropped, and a depth-weighted mean of the rest.
// Binance is part of the engine's venue set but refuses US-region requests, so it is absent.
//
// Pure fetch + arithmetic, used only by scripts/prism-cover.ts to draw the cover image. Every number here is a JS float; the engine itself is exact.

export type Venue = 'coinbase' | 'kraken' | 'okx';
export type Pool = 'USDT/USDC' | 'USDG/USDC' | 'PYUSD/USDC';

export const POOLS: Pool[] = ['USDT/USDC', 'USDG/USDC', 'PYUSD/USDC'];
export const OUTLIER_BPS = 5;   // pilot.toml [fair_value] venue_outlier_bps
export const MIN_VENUES = 2;
export const WINDOW_BPS = 25;   // half-width of the depth ladder kept around fair

export interface Level { price: number; qty: number }
export interface Side { bids: Level[]; asks: Level[] }

export interface VenueBook {
  venue: Venue;
  /** How the pool pair was reached on this venue: a direct symbol or a cross of two. */
  via: string;
  bids: Level[];
  asks: Level[];
  /** Microprice of the top of book, quote per base. */
  micro: number;
  /** Base quantity at the best bid plus best ask: the engine's depth weight. */
  depth: number;
  /** This venue's own top-of-book spread, in bp of its microprice. */
  spreadBps: number;
  /** Venue event time, ms since epoch, when the venue reports one. */
  ts: number | null;
  /** True when the venue was dropped as an outlier against the median. */
  outlier: boolean;
}

export interface PoolBook {
  pool: Pool;
  /** Composite fair value, quote per base; null when fewer than MIN_VENUES agree. */
  fair: number | null;
  /** Highest bid and lowest ask across contributing venues. Venues can cross each other. */
  bestBid: number | null;
  bestAsk: number | null;
  /** Spread of the contributing venues' microprices (max less min), in bp of fair. */
  dispersionBps: number | null;
  venues: VenueBook[];
  /** Contributing venues' levels merged, within WINDOW_BPS of fair, best first. */
  bids: Level[];
  asks: Level[];
}

export interface BookSnapshot {
  at: number;
  pools: PoolBook[];
  /** Raw symbol fetches that failed, as `venue symbol: reason`. */
  errors: string[];
}

// ---- raw symbol fetches ------------------------------------------------------------------

type Raw = { venue: Venue; symbol: string; bids: Level[]; asks: Level[]; ts: number | null };

const DEPTH = 25;
const TIMEOUT_MS = 5000;

async function getJson(url: string): Promise<any> {
  const res = await fetch(url, {
    headers: { accept: 'application/json', 'user-agent': 'cdurbin.xyz prism book (+https://cdurbin.xyz)' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function levels(rows: any[], take = DEPTH): Level[] {
  const out: Level[] = [];
  for (const r of rows ?? []) {
    const price = Number(r[0]);
    const qty = Number(r[1]);
    if (Number.isFinite(price) && Number.isFinite(qty) && price > 0 && qty > 0) out.push({ price, qty });
    if (out.length >= take) break;
  }
  return out;
}

async function coinbase(product: string): Promise<Raw> {
  const j = await getJson(`https://api.exchange.coinbase.com/products/${product}/book?level=2`);
  const ts = j.time ? Date.parse(j.time) : null;
  return { venue: 'coinbase', symbol: product, bids: levels(j.bids), asks: levels(j.asks), ts: Number.isFinite(ts as number) ? ts : null };
}

async function kraken(pair: string): Promise<Raw> {
  const j = await getJson(`https://api.kraken.com/0/public/Depth?pair=${pair}&count=${DEPTH}`);
  if (j.error?.length) throw new Error(j.error.join(','));
  const book = Object.values(j.result ?? {})[0] as any;
  const stamps = [...(book?.bids ?? []), ...(book?.asks ?? [])].map((r: any) => Number(r[2]) * 1000);
  const ts = stamps.length ? Math.max(...stamps) : null;
  return { venue: 'kraken', symbol: pair, bids: levels(book?.bids), asks: levels(book?.asks), ts };
}

async function okx(instId: string): Promise<Raw> {
  const j = await getJson(`https://www.okx.com/api/v5/market/books?instId=${instId}&sz=${DEPTH}`);
  if (j.code !== '0') throw new Error(j.msg || `code ${j.code}`);
  const d = j.data?.[0];
  return { venue: 'okx', symbol: instId, bids: levels(d?.bids), asks: levels(d?.asks), ts: d?.ts ? Number(d.ts) : null };
}

/** The engine's pinned symbols (engine-ports price_source.rs), less Binance. */
const SYMBOLS: Array<[string, () => Promise<Raw>]> = [
  ['coinbase USDT-USDC', () => coinbase('USDT-USDC')],
  ['kraken USDC/USDT', () => kraken('USDCUSDT')],
  ['kraken USDG/USDC', () => kraken('USDGUSDC')],
  ['kraken PYUSD/USD', () => kraken('PYUSDUSD')],
  ['kraken USDC/USD', () => kraken('USDCUSD')],
  ['okx USDC-USDT', () => okx('USDC-USDT')],
  ['okx USDG-USDT', () => okx('USDG-USDT')],
  ['okx PYUSD-USDT', () => okx('PYUSD-USDT')],
];

// ---- book algebra ------------------------------------------------------------------------

/** A book quoted as quote-per-base becomes base-per-quote: bids and asks swap and invert. */
function invert(b: Side): Side {
  const flip = (ls: Level[]) => ls.map((l) => ({ price: 1 / l.price, qty: l.qty * l.price }));
  return { bids: flip(b.asks), asks: flip(b.bids) };
}

/**
 * A/C from A/B and C/B: a bid for A in C is a bid for A in B converted at the best ask of C
 * in B (buying C to pay out), and symmetrically. The ladder keeps A/B's shape converted at
 * the top of C/B, whose depth in these stable legs dwarfs it.
 */
function cross(ab: Side, cb: Side): Side | null {
  const cAsk = cb.asks[0]?.price;
  const cBid = cb.bids[0]?.price;
  if (!cAsk || !cBid) return null;
  return {
    bids: ab.bids.map((l) => ({ price: l.price / cAsk, qty: l.qty })),
    asks: ab.asks.map((l) => ({ price: l.price / cBid, qty: l.qty })),
  };
}

/** Each pool's path on each venue, in the engine's quote convention (USDC per base). */
function derive(raw: Map<string, Raw>): Record<Pool, Array<{ venue: Venue; via: string; side: Side; ts: number | null }>> {
  const r = (k: string) => raw.get(k);
  const out: Record<Pool, Array<{ venue: Venue; via: string; side: Side; ts: number | null }>> = {
    'USDT/USDC': [], 'USDG/USDC': [], 'PYUSD/USDC': [],
  };
  const push = (pool: Pool, venue: Venue, via: string, side: Side | null, ts: number | null) => {
    if (side && side.bids.length && side.asks.length) out[pool].push({ venue, via, side, ts });
  };
  const ts2 = (a?: Raw, b?: Raw) => (a?.ts != null && b?.ts != null ? Math.min(a.ts, b.ts) : a?.ts ?? b?.ts ?? null);

  const cbUsdtUsdc = r('coinbase USDT-USDC');
  const krUsdcUsdt = r('kraken USDC/USDT');
  const okUsdcUsdt = r('okx USDC-USDT');
  if (cbUsdtUsdc) push('USDT/USDC', 'coinbase', 'USDT-USDC', cbUsdtUsdc, cbUsdtUsdc.ts);
  if (krUsdcUsdt) push('USDT/USDC', 'kraken', '1 / USDC/USDT', invert(krUsdcUsdt), krUsdcUsdt.ts);
  if (okUsdcUsdt) push('USDT/USDC', 'okx', '1 / USDC-USDT', invert(okUsdcUsdt), okUsdcUsdt.ts);

  const krUsdgUsdc = r('kraken USDG/USDC');
  const okUsdgUsdt = r('okx USDG-USDT');
  if (krUsdgUsdc) push('USDG/USDC', 'kraken', 'USDG/USDC', krUsdgUsdc, krUsdgUsdc.ts);
  if (okUsdgUsdt && okUsdcUsdt) push('USDG/USDC', 'okx', 'USDG-USDT / USDC-USDT', cross(okUsdgUsdt, okUsdcUsdt), ts2(okUsdgUsdt, okUsdcUsdt));

  const krPyusdUsd = r('kraken PYUSD/USD');
  const krUsdcUsd = r('kraken USDC/USD');
  const okPyusdUsdt = r('okx PYUSD-USDT');
  if (krPyusdUsd && krUsdcUsd) push('PYUSD/USDC', 'kraken', 'PYUSD/USD / USDC/USD', cross(krPyusdUsd, krUsdcUsd), ts2(krPyusdUsd, krUsdcUsd));
  if (okPyusdUsdt && okUsdcUsdt) push('PYUSD/USDC', 'okx', 'PYUSD-USDT / USDC-USDT', cross(okPyusdUsdt, okUsdcUsdt), ts2(okPyusdUsdt, okUsdcUsdt));
  return out;
}

// ---- composite (fair.rs) -----------------------------------------------------------------

/** Best bid weighted toward the ask by the bid's share of top-of-book quantity. */
function microprice(side: Side): { micro: number; depth: number } | null {
  const bid = side.bids[0];
  const ask = side.asks[0];
  if (!bid || !ask || bid.price >= ask.price) return null;
  const depth = bid.qty + ask.qty;
  return { micro: bid.price + ((ask.price - bid.price) * bid.qty) / depth, depth };
}

function median(sorted: number[]): number {
  const lo = sorted[Math.floor((sorted.length - 1) / 2)];
  const hi = sorted[Math.floor(sorted.length / 2)];
  return lo + (hi - lo) / 2;
}

export function compose(pool: Pool, legs: Array<{ venue: Venue; via: string; side: Side; ts: number | null }>): PoolBook {
  const venues: VenueBook[] = [];
  for (const leg of legs) {
    const m = microprice(leg.side);
    if (!m) continue;
    const spreadBps = ((leg.side.asks[0].price - leg.side.bids[0].price) / m.micro) * 10_000;
    venues.push({ venue: leg.venue, via: leg.via, bids: leg.side.bids, asks: leg.side.asks, micro: m.micro, depth: m.depth, spreadBps, ts: leg.ts, outlier: false });
  }
  let fair: number | null = null;
  if (venues.length >= MIN_VENUES) {
    const center = median(venues.map((v) => v.micro).sort((a, b) => a - b));
    for (const v of venues) v.outlier = Math.abs(v.micro - center) > (center * OUTLIER_BPS) / 10_000;
    const kept = venues.filter((v) => !v.outlier);
    if (kept.length >= MIN_VENUES) {
      const w = kept.reduce((s, v) => s + v.depth, 0);
      fair = kept.reduce((s, v) => s + v.micro * v.depth, 0) / w;
    }
  }
  const kept = fair == null ? [] : venues.filter((v) => !v.outlier);
  const within = (p: number) => fair != null && Math.abs(p - fair) <= (fair * WINDOW_BPS) / 10_000;
  const bids = kept.flatMap((v) => v.bids).filter((l) => within(l.price)).sort((a, b) => b.price - a.price);
  const asks = kept.flatMap((v) => v.asks).filter((l) => within(l.price)).sort((a, b) => a.price - b.price);
  const bestBid = kept.length ? Math.max(...kept.map((v) => v.bids[0].price)) : null;
  const bestAsk = kept.length ? Math.min(...kept.map((v) => v.asks[0].price)) : null;
  const micros = kept.map((v) => v.micro);
  const dispersionBps = fair != null && micros.length ? ((Math.max(...micros) - Math.min(...micros)) / fair) * 10_000 : null;
  return { pool, fair, bestBid, bestAsk, dispersionBps, venues, bids, asks };
}

/** Read every pinned symbol once and compose the three pool books. */
export async function readBooks(): Promise<BookSnapshot> {
  const raw = new Map<string, Raw>();
  const errors: string[] = [];
  await Promise.all(
    SYMBOLS.map(async ([key, get]) => {
      try {
        raw.set(key, await get());
      } catch (e: any) {
        errors.push(`${key}: ${e?.message ?? String(e)}`);
      }
    }),
  );
  const legs = derive(raw);
  return { at: Date.now(), pools: POOLS.map((p) => compose(p, legs[p])), errors };
}
