import { z } from "zod";
import { createHash, randomUUID } from "node:crypto";
export const uid = randomUUID;
export const hash = (x) => createHash("sha256").update(x).digest("hex");
export const now = () => Date.now();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const bounded = (value, lo, hi) => Math.min(hi, Math.max(lo, value));
export const envNum = (key, fallback, lo, hi) => {
  const v = Number(process.env[key] || fallback);
  if (!Number.isFinite(v) || v < lo || v > hi)
    throw Error("Invalid setting " + key);
  return v;
};
export const limits = () => ({
  rps: envNum("JEV_RPS", 80, 1, 10000),
  tps: envNum("JEV_TPS", 100000, 1000, 10000000),
  concurrency: envNum("JEV_CONCURRENCY", 8, 1, 1024),
  reserve: envNum("RESERVED_CAPACITY", 0.1, 0, 0.8),
  kick: envNum("KICK_RPS", 2, 1, 1000),
  window: envNum("BATCH_WINDOW_MS", 250, 0, 1000),
  questions: envNum("MAX_QUESTIONS", 96, 1, 4096),
  batch: envNum("MAX_BATCH", 32, 1, 256),
  bytes: envNum("MAX_REQUEST_BYTES", 60000, 1024, 64000),
  deadline: envNum("DECISION_DEADLINE_MS", 5000, 500, 60000),
  price: envNum("USD_PER_MILLION_INPUT", 0.042, 0, 1000),
  cap: envNum("CHANNEL_QUEUE_CAP", 2500, 10, 100000),
});
export const ruleSchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
    name: z.string().trim().min(1).max(70),
    instruction: z.string().trim().min(3).max(640),
    examples: z.string().max(400).default(""),
    exceptions: z.string().max(400).default(""),
    action: z.enum(["allow", "review", "delete", "timeout", "ban"]),
    minutes: z.number().int().min(1).max(10080).default(10),
    threshold: z.number().min(0.5).max(1),
    priority: z.number().int().min(0).max(100),
    enabled: z.boolean(),
    expires: z.number().int().nonnegative().nullable().default(null),
  })
  .strict();
export const settingsSchema = z.object({
  retention: z.number().int().min(1).max(1440).default(30),
  budget: z.number().min(0.001).max(10000).default(2),
  rps: z.number().int().min(1).max(10000).default(24),
  trusted: z
    .array(z.string().regex(/^\d{1,16}$/))
    .max(100)
    .default([]),
  exemptMods: z.boolean().default(true),
  context: z.string().max(512).default(""),
  allowed: z
    .array(z.enum(["delete", "timeout"]))
    .max(2)
    .default(["delete", "timeout"]),
  model: z.enum(["jev-1.14.0", "jev-1.13.0"]).default("jev-1.14.0"),
  floor: z.number().min(0.5).max(1).default(0.85),
});
export const settings = (ch) => settingsSchema.parse(ch.settings);
export const syntheticGateway = () =>
  ["gateway", "jev"].includes(process.env.SYNTHETIC_PROVIDER);
export function approved(channel) {
  const approvals = JSON.parse(process.env.GATEWAY_TRANSFER_APPROVALS || "{}");
  return (
    process.env.ENABLE_LIVE === "true" &&
    typeof approvals[channel] === "string" &&
    approvals[channel].trim().length > 0
  );
}
export const streamIsLive = (ch, clock = now()) =>
  !!ch.stream_started && Number(ch.stream_checked) > clock - 150000;

export const liveProcessing = (ch, clock = now()) =>
  approved(ch.id) &&
  ch.mode === "autonomous" &&
  !ch.stopped &&
  streamIsLive(ch, clock);
export const httpError = (status, code) =>
  Object.assign(new Error(code), { status, code });
export const activeRules = (rules, time = now()) =>
  rules
    .filter((r) => r.enabled && (!r.expires || r.expires > time))
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        (a.action === "allow" ? -1 : 0) - (b.action === "allow" ? -1 : 0) ||
        a.id.localeCompare(b.id),
    );

export const grantCurrent = (ch, time = now()) =>
  Boolean(ch.vault) && Number(ch.grant_checked) > time - 120000;
