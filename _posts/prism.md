---
title: 'Prism'
coverImage: '/assets/blog/prism/cover.png'
date: '12.31.2026'
type: 'Code'
excerpt: Prism is a deterministic market-making engine for stablecoin pairs. It quotes continuous two-sided markets in Hadron pools on Solana, repricing every slot from one composite fair value.
topic: 'Market Making'
---

Prism is a deterministic market-making engine for stablecoin pairs. It quotes continuous two-sided markets in Hadron pools on Solana for USDT/USDC, USDG/USDC and PYUSD/USDC, repricing every slot from one fair value.

That fair value is a composite microprice from Coinbase, Kraken, OKX and Binance. Each venue gets one vote, stale and outlying venues are dropped, and an independent CoinGecko mark acts as a circuit breaker rather than a price input. Around the mark, a skew moves the quote so the market pays to take inventory off the book, and a half-spread charges each dollar for venue fees, the measured cost of rebalancing through Jupiter, adverse selection and size risk.

Everything behind the quote is exact and durable: Rust with integer arithmetic, a pure ledger kernel, PostgreSQL as the authoritative record, finalized-only fills and deterministic replay. A separate signer process holds the key, decodes every transaction before it signs and enforces an allowlist, caps and a midprice band. Quoting halts on an unknown program build.

The cover image is a snapshot of those venue books: cumulative depth within 25 bp of the composite fair value for each pool, drawn the way the engine composes it.
