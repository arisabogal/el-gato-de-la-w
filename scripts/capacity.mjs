import { writeFile } from "node:fs/promises";
import { limits } from "../server/config.mjs";
import { plan, sizeOf } from "../server/inference.mjs";
import { presets, synthetic } from "../server/fixtures.mjs";
const cfg = limits(),
  ch = { id: "capacity", version: 1, settings: { model: "jev-1.14.0" } };
const perByte = Number(process.env.BYTES_PER_TOKEN || 4),
  providerMs = Number(process.env.ASSUMED_PROVIDER_MS || 200);
const results = [];
for (const [channels, rate] of [
  [1, 35000 / 3600],
  [1, 80000 / 3600],
  [1, 25],
  [1, 100],
  [1, 500],
  [100, 35000 / 3600],
  [300, 35000 / 3600],
]) {
  const n = Math.min(
    cfg.batch,
    Math.floor(cfg.questions / presets.length),
    Math.max(1, Math.ceil((rate * cfg.window) / 1000)),
  );
  const messages = Array.from({ length: n }, (_, i) => synthetic(ch, i));
  const size = sizeOf(plan(presets, messages, ch));
  const rps = (channels * rate) / n,
    tps = (rps * size.bytes) / perByte,
    reserved = rps * size.tokens;
  results.push({
    channels,
    messages_per_second: rate * channels,
    batch: n,
    requests_per_second: rps,
    illustrative_tokens_per_second: tps,
    upper_reservation_tokens_per_second: reserved,
    required_concurrent_requests: (rps * providerMs) / 1000,
    illustrative_usd_per_hour: (tps * 3600 * cfg.price) / 1e6,
    within_assumed_provider_budget:
      rps <= cfg.rps * (1 - cfg.reserve) &&
      tps <= cfg.tps * (1 - cfg.reserve) &&
      (rps * providerMs) / 1000 <= cfg.concurrency,
  });
}
console.table(
  results.map((r) =>
    Object.fromEntries(
      Object.entries(r).map(([k, v]) => [
        k,
        typeof v === "number" ? +v.toFixed(2) : v,
      ]),
    ),
  ),
);
if (process.env.CAPACITY_REPORT)
  await writeFile(
    process.env.CAPACITY_REPORT,
    JSON.stringify(
      {
        assumptions: {
          bytes_per_token: perByte,
          provider_ms: providerMs,
          provisional_rps: cfg.rps,
          provisional_tps: cfg.tps,
          reserve: cfg.reserve,
          usd_per_million_tokens: cfg.price,
        },
        results,
      },
      null,
      2,
    ),
  );
