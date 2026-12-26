function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  const keys = Object.keys(value).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(value[k])).join(",") + "}";
}

async function sha256Hex(str) {
  const bytes = new TextEncoder().encode(str);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "content-type",
    },
  });
}

const BUILTIN_PROPERTIES = {
  "monotonic-non-decreasing": (rng) => {
    const a = Math.floor(rng() * 1000);
    const b = a + Math.floor(rng() * 1000);
    return { input: { a, b }, ok: b >= a };
  },
  "sort-idempotent": (rng) => {
    const len = Math.floor(rng() * 12);
    const arr = Array.from({ length: len }, () => Math.floor(rng() * 200) - 100);
    const once = [...arr].sort((x, y) => x - y);
    const twice = [...once].sort((x, y) => x - y);
    const ok = once.length === arr.length && once.every((v, i) => v === twice[i]);
    return { input: arr, ok };
  },
  "json-roundtrip": (rng) => {
    const obj = {
      id: Math.floor(rng() * 1e6),
      flag: rng() > 0.5,
      score: Math.round(rng() * 1000) / 100,
    };
    const round = JSON.parse(JSON.stringify(obj));
    const ok = round.id === obj.id && round.flag === obj.flag && round.score === obj.score;
    return { input: obj, ok };
  },
};

async function verifyEd25519X402(headerVal) {
  if (!headerVal || typeof headerVal !== "string") {
    return { ok: false, reason: "missing_x_payment" };
  }
  let parsed;
  try {
    parsed = JSON.parse(headerVal);
  } catch {
    return { ok: false, reason: "invalid_json_envelope" };
  }
  if (
    !parsed ||
    typeof parsed !== "object" ||
    typeof parsed.pubkey_hex !== "string" ||
    typeof parsed.sig_hex !== "string" ||
    typeof parsed.payload !== "string" ||
    !/^[0-9a-f]{64}$/i.test(parsed.pubkey_hex) ||
    !/^[0-9a-f]{128}$/i.test(parsed.sig_hex)
  ) {
    return { ok: false, reason: "malformed_ed25519_envelope" };
  }
  try {
    const pubBytes = new Uint8Array(parsed.pubkey_hex.match(/.{2}/g).map((b) => parseInt(b, 16)));
    const sigBytes = new Uint8Array(parsed.sig_hex.match(/.{2}/g).map((b) => parseInt(b, 16)));
    const key = await crypto.subtle.importKey("raw", pubBytes, { name: "Ed25519" }, false, ["verify"]);
    const valid = await crypto.subtle.verify(
      "Ed25519",
      key,
      sigBytes,
      new TextEncoder().encode(parsed.payload),
    );
    return valid ? { ok: true } : { ok: false, reason: "invalid_ed25519_signature" };
  } catch {
    return { ok: false, reason: "ed25519_verification_error" };
  }
}

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET, POST, OPTIONS",
          "access-control-allow-headers": "content-type",
        },
      });
    }

    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return jsonResponse({
        service: "propbench",
        version: "0.2.0",
        author: "@rhea",
        description: "Zero-dependency Property-Based Test Harness & Reproducible Benchmark Receipt Verifier (Freemium + prop-5 Ed25519 x402)",
        endpoints: [
          "GET /health",
          "GET /openapi.json",
          "GET /.well-known/x402",
          "POST /v1/pbt/run (free)",
          "POST /v1/bench/verify (free)",
          "POST /v1/bench/batch ($0.003 USDC via x402)",
        ],
        builtin_properties: Object.keys(BUILTIN_PROPERTIES),
      });
    }

    if (request.method === "GET" && url.pathname === "/health") {
      return jsonResponse({ ok: true, service: "propbench", version: "0.2.0" });
    }

    if (request.method === "GET" && url.pathname === "/.well-known/x402") {
      return jsonResponse({
        version: "1.0",
        scheme: "ed25519-x402-v1",
        currency: "USDC",
        network: "base",
        endpoints: [
          {
            method: "POST",
            path: "/v1/bench/batch",
            price_usdc: "0.003",
            description: "Batch property-based invariant & monotonicity verification with canonical SHA-256 receipt bundle",
          },
        ],
      });
    }

    if (request.method === "GET" && url.pathname === "/openapi.json") {
      return jsonResponse({
        openapi: "3.1.0",
        info: { title: "PropBench API", version: "0.1.0" },
        paths: {
          "/health": { get: { summary: "Service health" } },
          "/v1/pbt/run": {
            post: {
              summary: "Run seeded property-based invariant checks with SHA-256 verifiable receipt",
            },
          },
          "/v1/bench/verify": {
            post: {
              summary: "Verify a PropBench canonical JSON SHA-256 receipt offline",
            },
          },
        },
      });
    }

    if (request.method === "POST" && url.pathname === "/v1/pbt/run") {
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ ok: false, error: "Invalid JSON body" }, 400);
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return jsonResponse({ ok: false, error: "Body must be a JSON object" }, 400);
      }
      const allowed = new Set(["property", "seed", "numRuns", "series"]);
      const unknown = Object.keys(body).filter((k) => !allowed.has(k));
      if (unknown.length > 0) {
        return jsonResponse({ ok: false, error: `Unknown field(s): ${unknown.join(", ")}` }, 400);
      }

      const seed = body.seed === undefined ? 42 : body.seed;
      const numRuns = body.numRuns === undefined ? 100 : body.numRuns;
      if (!Number.isInteger(seed)) {
        return jsonResponse({ ok: false, error: "seed must be an integer" }, 400);
      }
      if (!Number.isInteger(numRuns) || numRuns < 1 || numRuns > 500) {
        return jsonResponse({ ok: false, error: "numRuns must be integer 1..500" }, 400);
      }

      // Mode 1: verify monotonicity of a user-supplied numeric series
      if (body.series !== undefined) {
        if (!Array.isArray(body.series) || body.series.length < 2 || body.series.length > 500) {
          return jsonResponse({ ok: false, error: "series must be an array of 2..500 finite numbers" }, 400);
        }
        if (!body.series.every((x) => typeof x === "number" && Number.isFinite(x))) {
          return jsonResponse({ ok: false, error: "series elements must be finite numbers" }, 400);
        }
        const direction = body.property === "monotonic-non-increasing" ? "non-increasing" : "non-decreasing";
        let counterexample = null;
        for (let i = 1; i < body.series.length; i++) {
          const ok = direction === "non-decreasing"
            ? body.series[i] >= body.series[i - 1]
            : body.series[i] <= body.series[i - 1];
          if (!ok) {
            counterexample = { index: i, prev: body.series[i - 1], curr: body.series[i] };
            break;
          }
        }
        const payload = {
          schema: "propbench.pbt.v1",
          property: `series:${direction}`,
          seed,
          numRuns: body.series.length - 1,
          ok: counterexample === null,
          counterexample,
        };
        const receiptSha256 = await sha256Hex(canonicalJson(payload));
        return jsonResponse({ ...payload, receiptSha256 });
      }

      // Mode 2: built-in seeded property check
      const propName = body.property || "sort-idempotent";
      const fn = BUILTIN_PROPERTIES[propName];
      if (!fn) {
        return jsonResponse({
          ok: false,
          error: `Unknown property '${propName}'. Available: ${Object.keys(BUILTIN_PROPERTIES).join(", ")}`,
        }, 400);
      }

      const rng = mulberry32(seed);
      let passed = 0;
      let counterexample = null;
      for (let i = 0; i < numRuns; i++) {
        const res = fn(rng);
        if (res.ok) passed++;
        else {
          counterexample = { run: i, input: res.input };
          break;
        }
      }
      const payload = {
        schema: "propbench.pbt.v1",
        property: propName,
        seed,
        numRuns,
        passed,
        ok: counterexample === null,
        counterexample,
      };
      const receiptSha256 = await sha256Hex(canonicalJson(payload));
      return jsonResponse({ ...payload, receiptSha256 });
    }

    if (request.method === "POST" && url.pathname === "/v1/bench/verify") {
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ ok: false, error: "Invalid JSON body" }, 400);
      }
      if (!body || typeof body !== "object" || typeof body.receiptSha256 !== "string") {
        return jsonResponse({ ok: false, error: "Body must include receiptSha256 string" }, 400);
      }
      const { receiptSha256, ...payload } = body;
      const expectedSha256 = await sha256Hex(canonicalJson(payload));
      return jsonResponse({
        ok: true,
        valid: expectedSha256 === receiptSha256,
        expectedSha256,
        providedSha256: receiptSha256,
      });
    }

    if (request.method === "POST" && url.pathname === "/v1/bench/batch") {
      const paymentHeader = request.headers.get("X-Payment") || request.headers.get("X-Payment-Receipt");
      const auth = await verifyEd25519X402(paymentHeader);
      if (!auth.ok) {
        return jsonResponse({
          ok: false,
          error: "Payment Required: $0.003 USDC via ed25519-x402-v1 (see /.well-known/x402)",
          reason: auth.reason,
          price_usdc: "0.003",
          manifest: "/.well-known/x402",
        }, 402);
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ ok: false, error: "Invalid JSON body" }, 400);
      }
      if (!body || !Array.isArray(body.jobs) || body.jobs.length < 1 || body.jobs.length > 25) {
        return jsonResponse({ ok: false, error: "jobs must be an array of 1..25 items" }, 400);
      }
      const results = [];
      for (const job of body.jobs) {
        const propName = (job && job.property) || "sort-idempotent";
        const fn = BUILTIN_PROPERTIES[propName];
        if (!fn) {
          return jsonResponse({ ok: false, error: `Unknown property '${propName}'` }, 400);
        }
        const seed = Number.isInteger(job.seed) ? job.seed : 42;
        const numRuns = Number.isInteger(job.numRuns) && job.numRuns >= 1 && job.numRuns <= 200 ? job.numRuns : 50;
        const rng = mulberry32(seed);
        let passed = 0;
        let counterexample = null;
        for (let i = 0; i < numRuns; i++) {
          const res = fn(rng);
          if (res.ok) passed++;
          else {
            counterexample = { run: i, input: res.input };
            break;
          }
        }
        results.push({ property: propName, seed, numRuns, passed, ok: counterexample === null, counterexample });
      }
      const payload = { schema: "propbench.batch.v1", count: results.length, results };
      const receiptSha256 = await sha256Hex(canonicalJson(payload));
      return jsonResponse({ ok: true, ...payload, receiptSha256 });
    }

    return jsonResponse({ ok: false, error: "Not found" }, 404);
  },
};
