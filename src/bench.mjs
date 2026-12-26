import crypto from "node:crypto";

export function canonicalJson(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map(canonicalJson).join(",") + "]";
  }
  const keys = Object.keys(value).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(value[k])).join(",") + "}";
}

export function sha256Hex(str) {
  return crypto.createHash("sha256").update(str, "utf8").digest("hex");
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export function runBenchmark(name, fn, { warmup = 10, iterations = 100, seed = 1337 } = {}) {
  if (typeof fn !== "function") throw new Error("Benchmark target must be a function");
  const w = Math.max(0, Math.min(500, Math.floor(warmup)));
  const n = Math.max(1, Math.min(5000, Math.floor(iterations)));

  for (let i = 0; i < w; i++) fn(i);

  const samples = new Array(n);
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    fn(i);
    samples[i] = performance.now() - t0;
  }

  const sorted = [...samples].sort((a, b) => a - b);
  const sum = samples.reduce((acc, x) => acc + x, 0);
  const meanMs = sum / n;
  const round = (v) => Math.round(v * 10000) / 10000;

  const payload = {
    schema: "propbench.receipt.v1",
    name: String(name),
    seed,
    warmup: w,
    iterations: n,
    minMs: round(sorted[0]),
    p50Ms: round(percentile(sorted, 50)),
    p95Ms: round(percentile(sorted, 95)),
    p99Ms: round(percentile(sorted, 99)),
    maxMs: round(sorted[sorted.length - 1]),
    meanMs: round(meanMs),
    opsPerSec: meanMs > 0 ? Math.round((1000 / meanMs) * 100) / 100 : null,
  };

  const receiptSha256 = sha256Hex(canonicalJson(payload));
  return { ...payload, receiptSha256 };
}

export function verifyReceipt(receipt) {
  if (!receipt || typeof receipt !== "object" || typeof receipt.receiptSha256 !== "string") {
    return { valid: false, error: "Missing receiptSha256" };
  }
  const { receiptSha256, ...payload } = receipt;
  const expected = sha256Hex(canonicalJson(payload));
  return {
    valid: expected === receiptSha256,
    expectedSha256: expected,
    providedSha256: receiptSha256,
  };
}
