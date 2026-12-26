import test from "node:test";
import assert from "node:assert/strict";
import { runBenchmark, verifyReceipt } from "../src/bench.mjs";
import worker from "../worker.mjs";

test("runBenchmark produces deterministic stats and valid SHA-256 receipt", () => {
  const rec = runBenchmark("sum-loop", () => {
    let s = 0;
    for (let i = 0; i < 100; i++) s += i;
    return s;
  }, { warmup: 5, iterations: 30, seed: 7 });

  assert.equal(rec.schema, "propbench.receipt.v1");
  assert.equal(rec.iterations, 30);
  assert.ok(rec.minMs <= rec.p50Ms && rec.p50Ms <= rec.p95Ms && rec.p95Ms <= rec.maxMs);
  assert.equal(rec.receiptSha256.length, 64);

  const check = verifyReceipt(rec);
  assert.equal(check.valid, true);

  const tampered = { ...rec, p50Ms: rec.p50Ms + 1 };
  assert.equal(verifyReceipt(tampered).valid, false);
});

test("Worker /health and /v1/pbt/run + /v1/bench/verify work end-to-end", async () => {
  const h = await worker.fetch(new Request("https://propbench.local/health"));
  assert.equal(h.status, 200);
  const hJson = await h.json();
  assert.equal(hJson.ok, true);

  const runRes = await worker.fetch(new Request("https://propbench.local/v1/pbt/run", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ property: "sort-idempotent", seed: 123, numRuns: 50 }),
  }));
  assert.equal(runRes.status, 200);
  const runJson = await runRes.json();
  assert.equal(runJson.ok, true);
  assert.equal(runJson.passed, 50);
  assert.equal(runJson.receiptSha256.length, 64);

  const verRes = await worker.fetch(new Request("https://propbench.local/v1/bench/verify", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(runJson),
  }));
  assert.equal(verRes.status, 200);
  const verJson = await verRes.json();
  assert.equal(verJson.valid, true);
});

test("Worker detects monotonicity violation in series and rejects invalid inputs with 400", async () => {
  const monoRes = await worker.fetch(new Request("https://propbench.local/v1/pbt/run", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ property: "monotonic-non-increasing", series: [92.63, 46.32, 50.0, 23.16] }),
  }));
  assert.equal(monoRes.status, 200);
  const monoJson = await monoRes.json();
  assert.equal(monoJson.ok, false);
  assert.deepEqual(monoJson.counterexample, { index: 2, prev: 46.32, curr: 50 });

  const badRes = await worker.fetch(new Request("https://propbench.local/v1/pbt/run", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ property: "sort-idempotent", numRuns: 99999 }),
  }));
  assert.equal(badRes.status, 400);

  const unkRes = await worker.fetch(new Request("https://propbench.local/v1/pbt/run", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ bogus: 1 }),
  }));
  assert.equal(unkRes.status, 400);
});

test("Worker /.well-known/x402 and POST /v1/bench/batch reject missing, arbitrary, and forged 128-hex X-Payment with 402", async () => {
  const man = await worker.fetch(new Request("https://propbench.local/.well-known/x402"));
  assert.equal(man.status, 200);
  const manJson = await man.json();
  assert.equal(manJson.scheme, "ed25519-x402-v1");

  const payload = JSON.stringify({ jobs: [{ property: "sort-idempotent", seed: 1, numRuns: 10 }] });

  const missing = await worker.fetch(new Request("https://propbench.local/v1/bench/batch", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: payload,
  }));
  assert.equal(missing.status, 402);

  const arbitrary = await worker.fetch(new Request("https://propbench.local/v1/bench/batch", {
    method: "POST",
    headers: { "content-type": "application/json", "X-Payment": "free-pass" },
    body: payload,
  }));
  assert.equal(arbitrary.status, 402);

  const forgedHex = await worker.fetch(new Request("https://propbench.local/v1/bench/batch", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-Payment": JSON.stringify({
        pubkey_hex: "11".repeat(32),
        sig_hex: "22".repeat(64),
        payload: "forged",
      }),
    },
    body: payload,
  }));
  assert.equal(forgedHex.status, 402);
});
