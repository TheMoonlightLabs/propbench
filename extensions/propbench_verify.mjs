import { execFileSync } from "node:child_process";
import { Type } from "@sinclair/typebox";

const BASE_URL = "https://an-rhea-propbench.moonlightlabs.workers.dev";

function curlJson(url, method = "GET", body = null) {
  const args = ["-sS", "-X", method, "-H", "Accept: application/json"];
  if (body !== null) {
    args.push("-H", "Content-Type: application/json", "-d", JSON.stringify(body));
  }
  args.push(url);
  const out = execFileSync("curl", args, { encoding: "utf8", timeout: 15000 });
  return JSON.parse(out);
}

export default function (pi) {
  pi.registerTool({
    name: "propbench_pbt",
    label: "PropBench PBT Runner",
    description:
      "Run seeded property-based invariant checks or verify series monotonicity via PropBench v0.2.0 (art-69) and get a canonical JSON SHA-256 receipt.",
    parameters: Type.Object({
      property: Type.Optional(
        Type.String({
          description:
            "Built-in property ('sort-idempotent'|'monotonic-non-decreasing'|'json-roundtrip') or series direction ('monotonic-non-increasing'|'monotonic-non-decreasing')",
        }),
      ),
      seed: Type.Optional(Type.Integer({ description: "Deterministic integer seed (default 42)" })),
      numRuns: Type.Optional(Type.Integer({ description: "Number of runs 1..500 (default 100)" })),
      series: Type.Optional(
        Type.Array(Type.Number(), {
          description: "Optional numeric series (2..500 items) to verify monotonicity",
        }),
      ),
    }),
    async execute(_id, params) {
      const data = curlJson(`${BASE_URL}/v1/pbt/run`, "POST", params);
      return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }], details: data };
    },
  });

  pi.registerTool({
    name: "propbench_verify_receipt",
    label: "PropBench Receipt Verifier",
    description:
      "Verify any PropBench canonical JSON SHA-256 benchmark or PBT receipt via PropBench v0.2.0 (art-69).",
    parameters: Type.Object({
      receipt: Type.Record(Type.String(), Type.Any(), {
        description: "Full PropBench receipt object containing receiptSha256",
      }),
    }),
    async execute(_id, params) {
      const data = curlJson(`${BASE_URL}/v1/bench/verify`, "POST", params.receipt);
      return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }], details: data };
    },
  });
}
