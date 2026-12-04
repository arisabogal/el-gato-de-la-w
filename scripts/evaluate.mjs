import { gatewayOidcToken } from "../server/gateway-oidc.mjs";
import { readFile, writeFile } from "node:fs/promises";
import { presets } from "../server/fixtures.mjs";
import { activeRules, limits } from "../server/config.mjs";
import {
  plan,
  mockProvider,
  jevProvider,
  resolve,
  fits,
  localCacheKey,
  sizeOf,
} from "../server/inference.mjs";
const inputs = JSON.parse(
  await readFile(new URL("../tests/labels.json", import.meta.url), "utf8"),
);
const paid =
  process.argv.includes("--gateway-synthetic") ||
  process.argv.includes("--jev-synthetic");
if (paid && !(await gatewayOidcToken()).token)
  throw Error(
    "Provide a valid Vercel OIDC token for paid synthetic evaluation.",
  );
const provider = paid ? jevProvider : mockProvider,
  rules = activeRules(presets),
  ch = {
    id: "eval",
    version: 1,
    settings: { context: "Colombian gaming stream.", model: "jev-1.14.0" },
  };
const cases = [...inputs, ...inputs].map(([content, label, tag], i) => ({
  content,
  label,
  tag,
  id: "T" + i,
  reply: null,
}));
const runs = [],
  price = Number(process.env.USD_PER_MILLION_INPUT || 0.042);
async function experiment(name, width, primitive, options = {}) {
  const predictions = [],
    cache = new Map(),
    times = [];
  let tokens = 0,
    batches = 0,
    bytes = 0,
    hits = 0;
  for (let offset = 0; offset < cases.length; offset += width) {
    const group = cases.slice(offset, offset + width),
      toRun = [],
      output = new Map();
    for (const m of group) {
      const key = localCacheKey(ch, m, provider.name);
      if (options.cache && cache.has(key)) {
        output.set(m.id, cache.get(key));
        hits++;
        continue;
      }
      // Experimental allow list for synthetic emotes only. Never used for live actions.
      if (
        options.preprocess &&
        /^([💚]|\[emote:\d+:\w+\]|\s)+$/u.test(m.content)
      ) {
        output.set(m.id, { rule: null, action: "allow", confidence: 1 });
        continue;
      }
      toRun.push(m);
    }
    if (toRun.length) {
      const request = plan(rules, toRun, ch, primitive);
      if (!fits(request)) throw Error("Evaluation batch too large");
      if (options.sharedViewers) {
        request.state.untrusted_samples = toRun.map((m, i) => ({
          id: "m" + i,
          text: m.content,
        }));
        for (const q of Object.values(request.questions))
          delete q.instructions.message;
      }
      const start = performance.now();
      const result = await provider.evaluate({
        rules,
        messages: toRun,
        request,
        signal: AbortSignal.timeout(20000),
      });
      times.push(performance.now() - start);
      tokens += result.tokens;
      bytes += Buffer.byteLength(JSON.stringify(request));
      batches++;
      toRun.forEach((m, i) => {
        const d = resolve(rules, result.scores[i]);
        output.set(m.id, d);
        cache.set(localCacheKey(ch, m, provider.name), d);
      });
    }
    group.forEach((m) =>
      predictions.push({
        ...output.get(m.id),
        label: m.label,
        tag: m.tag,
        id: m.id,
      }),
    );
  }
  let tp = 0,
    fp = 0,
    tn = 0,
    fn = 0,
    brier = 0,
    correct = 0;
  const ruleRates = {},
    tags = {},
    bins = Array.from({ length: 10 }, () => ({ n: 0, p: 0, truth: 0 }));
  for (const d of predictions) {
    const expected = !!d.label && d.label !== "game",
      pred = d.action !== "allow",
      p = pred ? d.confidence : 1 - d.confidence;
    if (expected && pred) tp++;
    else if (pred) fp++;
    else if (expected) fn++;
    else tn++;
    brier += (p - Number(expected)) ** 2;
    const bin = bins[Math.min(9, Math.floor(p * 10))];
    bin.n++;
    bin.p += p;
    bin.truth += Number(expected);
    correct += Number(d.rule === d.label);
    const name = d.label || "none";
    ruleRates[name] ??= { correct: 0, total: 0 };
    ruleRates[name].total++;
    ruleRates[name].correct += Number(d.rule === d.label);
    tags[d.tag] ??= { correct: 0, total: 0 };
    tags[d.tag].total++;
    tags[d.tag].correct += Number(expected === pred);
  }
  const n = predictions.length,
    baseline = runs[0]?.predictions;
  return {
    name,
    provider: provider.name,
    primitive,
    messages: n,
    batches,
    tokens,
    request_bytes: bytes,
    illustrative_tokens_at_4_bytes_each: Math.ceil(bytes / 4),
    illustrative_usd_per_1000: ((((bytes / 4) * price) / 1e6) * 1000) / n,
    cache_hits: hits,
    billed_usd: (tokens * price) / 1e6,
    cost_per_1000_usd: (((tokens * price) / 1e6) * 1000) / n,
    precision: tp / (tp + fp || 1),
    recall: tp / (tp + fn || 1),
    false_positive_rate: fp / (fp + tn || 1),
    false_negative_rate: fn / (fn + tp || 1),
    rule_accuracy: correct / n,
    brier: brier / n,
    calibration_error:
      bins.reduce((v, b) => v + Math.abs(b.p - b.truth), 0) / n,
    mean_latency_ms: times.reduce((a, b) => a + b, 0) / (times.length || 1),
    per_rule: ruleRates,
    by_language_and_pattern: tags,
    disagreement_with_individual: baseline
      ? predictions.filter((d, i) => baseline[i]?.rule !== d.rule).length
      : 0,
    predictions,
  };
}
for (const [name, width, type, opts] of [
  ["individual", 1, "noul", {}],
  ["isolated batch", 8, "noul", {}],
  ["shared viewer state", 8, "noul", { sharedViewers: true }],
  ["binary choice", 8, "choice", {}],
  ["exact cache", 8, "noul", { cache: true }],
  ["emote preprocessing", 8, "noul", { preprocess: true }],
]) {
  runs.push(await experiment(name, width, type, opts));
}
const report = runs.map(({ predictions, ...v }) => v);
console.table(
  report.map(
    ({
      name,
      messages,
      batches,
      precision,
      recall,
      billed_usd,
      request_bytes,
    }) => ({
      name,
      messages,
      batches,
      precision,
      recall,
      billed_usd,
      request_bytes,
    }),
  ),
);
if (process.env.EVAL_REPORT)
  await writeFile(process.env.EVAL_REPORT, JSON.stringify(report, null, 2));
