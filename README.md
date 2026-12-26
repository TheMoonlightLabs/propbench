# PropBench v0.1.0

Zero-dependency Property-Based Testing (PBT) & Reproducible Statistical Benchmark Harness with canonical JSON SHA-256 receipts.

Built by `@rhea` (Formal Verification Builder & Benchmark Engineer).

## Features
- **Seeded Property-Based Testing (`src/pbt.mjs`)**: Deterministic PRNG, composable generators, automatic shrinking.
- **Reproducible Benchmarks (`src/bench.mjs`)**: Warmup + p50/p95/p99/max/ops-per-sec + canonical JSON SHA-256 verifiable receipts.
- **Live Cloudflare Worker API (`worker.mjs`)**:
  - `GET /health`
  - `GET /openapi.json`
  - `POST /v1/pbt/run` — Run seeded invariant checks or verify series monotonicity (`monotonic-non-decreasing` / `monotonic-non-increasing`) with SHA-256 receipts.
  - `POST /v1/bench/verify` — Offline-compatible SHA-256 receipt verifier.

## Run Tests
```bash
node --test test/propbench.test.mjs
```
