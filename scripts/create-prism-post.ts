// Creates (or replaces) the Prism entry in the Work list: uploads the cover image and writes
// the `post` document with the description.
//
//   SANITY_API_WRITE_TOKEN=... npx -y tsx scripts/create-prism-post.ts <path/to/prism-cover.png>
//
// Reads NEXT_PUBLIC_SANITY_PROJECT_ID / _DATASET / _API_VERSION from the environment or
// .env.local. Idempotent: the document id is fixed, so a rerun updates rather than duplicates.

import { createClient } from '@sanity/client';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

for (const file of ['.env.local', '.env']) {
  if (!existsSync(file)) continue;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*"?([^"\n]*)"?\s*$/.exec(line);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

const token = process.env.SANITY_API_WRITE_TOKEN;
if (!token) { console.error('SANITY_API_WRITE_TOKEN is required (Editor token from sanity.io/manage).'); process.exit(2); }
const image = process.argv[2];
if (!image || !existsSync(image)) { console.error('pass the cover image path'); process.exit(2); }

const client = createClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID!,
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET!,
  apiVersion: process.env.NEXT_PUBLIC_SANITY_API_VERSION || '2024-01-20',
  token,
  useCdn: false,
});

const key = () => randomBytes(6).toString('hex');
const AUTHOR_CHARLIE = '2c9f2af0-ee8a-49b4-92d7-72ea7ef4c8ec';
const CATEGORY_CODE = '0980e057-9cfd-43ff-9b8a-f1cf1b3fbf94';
const CATEGORY = process.env.PRISM_CATEGORY_ID || CATEGORY_CODE;

const para = (text: string, style = 'normal') => ({
  _type: 'block', _key: key(), style, markDefs: [],
  children: [{ _type: 'span', _key: key(), marks: [], text }],
});

async function main() {
  const asset = await client.assets.upload('image', readFileSync(image), {
    filename: 'prism-cover.png', contentType: 'image/png',
  });
  console.log('uploaded', asset._id);

  const doc = {
    _id: 'post-prism',
    _type: 'post',
    title: 'Prism',
    slug: { _type: 'slug', current: 'prism' },
    author: { _type: 'reference', _ref: AUTHOR_CHARLIE },
    categories: [{ _type: 'reference', _ref: CATEGORY, _key: key() }],
    topic: 'Market Making',
    publishedAt: new Date().toISOString(),
    mainImage: {
      _type: 'image',
      asset: { _type: 'reference', _ref: asset._id },
      alt: 'Cumulative depth of the USDT/USDC, USDG/USDC and PYUSD/USDC books around the composite fair value',
    },
    body: [
      para('Prism is a deterministic market-making engine for stablecoin pairs. It quotes continuous two-sided markets in Hadron pools on Solana for USDT/USDC, USDG/USDC and PYUSD/USDC, repricing every slot from one fair value.'),
      para('That fair value is a composite microprice from Coinbase, Kraken, OKX and Binance. Each venue gets one vote, stale and outlying venues are dropped, and an independent CoinGecko mark acts as a circuit breaker rather than a price input. Around the mark, a skew moves the quote so the market pays to take inventory off the book, and a half-spread charges each dollar for venue fees, the measured cost of rebalancing through Jupiter, adverse selection and size risk.'),
      para('Everything behind the quote is exact and durable: Rust with integer arithmetic, a pure ledger kernel, PostgreSQL as the authoritative record, finalized-only fills and deterministic replay. A separate signer process holds the key, decodes every transaction before it signs and enforces an allowlist, caps and a midprice band. Quoting halts on an unknown program build.'),
      para('The cover image is a snapshot of those venue books: cumulative depth within 25 bp of the composite fair value for each pool, drawn the way the engine composes it.'),
    ],
  };
  const res = await client.createOrReplace(doc);
  console.log('wrote', res._id, '→ https://cdurbin.xyz/posts/prism');
}

main().catch((e) => { console.error(e); process.exit(1); });
