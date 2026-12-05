import { receiptSnapshot } from "./receipt.mjs";
import { gatewayOidcToken } from "./gateway-oidc.mjs";
import { hasKickModeration, kickCredentialsConfigured } from "./kick.mjs";
import { syntheticGateway } from "./config.mjs";
import { one, rows } from "./db.mjs";
import {
  approved,
  limits,
  now,
  settings,
  uid,
  streamIsLive,
} from "./config.mjs";
import { policies, enqueue } from "./queue.mjs";
import { presets, synthetic } from "./fixtures.mjs";
import { mockProvider, plan } from "./inference.mjs";
import { saveBatch } from "./engine.mjs";
export const decisionFeedFields = `d.*,j.author,j.content,j.reply,j.badges,
  (SELECT entry.body->>'name' FROM policy_history h
   CROSS JOIN LATERAL jsonb_array_elements(h.rules) AS entry(body)
   WHERE h.channel=d.channel AND h.version=d.version AND entry.body->>'id'=d.rule LIMIT 1) AS "ruleName"`;

export async function createChannel(db, id, name, { seedRules = true } = {}) {
  await db.tx(async (tx) => {
    const result = await one(
      tx,
      "INSERT INTO channel(id,name,session,started) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id",
      [id, name, uid(), now()],
    );
    await tx.query("INSERT INTO inbox_gate VALUES($1) ON CONFLICT DO NOTHING", [
      id,
    ]);
    await tx.query(
      "INSERT INTO action_gate VALUES($1) ON CONFLICT DO NOTHING",
      [id],
    );
    if (result && seedRules)
      for (const r of presets)
        await tx.query("INSERT INTO policy VALUES($1,$2,$3::jsonb)", [
          id,
          r.id,
          JSON.stringify(r),
        ]);
  });
}
// A replay uses a logical event clock. Every sample is evaluated by the local adapter.
export async function seedHistory(db, id) {
  const ch = await one(db, "SELECT * FROM channel WHERE id=$1", [id]);
  if (
    ch.mode !== "simulation" ||
    (await one(db, "SELECT id FROM job WHERE channel=$1 LIMIT 1", [id]))
  )
    return;
  const end = now(),
    start = end - 3600000,
    rules = await policies(db, id);
  await db.tx(async (tx) => {
    await tx.query("UPDATE channel SET started=$2 WHERE id=$1", [id, start]);
    for (let i = 0; i < 360; i++) {
      const timestamp = start + i * 10000,
        n = Math.max(
          2,
          Math.round(
            7 +
              3 * Math.sin(i * 0.073) +
              2 * Math.cos(i * 0.17) +
              6 * Math.sin(i * 0.31) ** 8 +
              3 * (i / 360),
          ),
        );
      const messages = Array.from({ length: n }, (_, k) =>
        synthetic(
          ch,
          (i * 47 + k * 7) % 593,
          timestamp + Math.floor((k * 210) / n),
        ),
      );
      const started = performance.now();
      await enqueue(tx, ch, messages, timestamp);
      const batch = { ch, rules, messages },
        result = await mockProvider.evaluate({
          ...batch,
          request: plan(rules, messages, ch),
        }),
        latency = Math.round(performance.now() - started),
        bid = uid();
      await saveBatch(
        tx,
        batch,
        result,
        latency,
        timestamp + 250 + latency,
        bid,
      );
      await tx.query("INSERT INTO usage VALUES($1,$2,$3,$4,$5,$6,0,0,$7,$8)", [
        bid,
        id,
        ch.session,
        timestamp,
        result.model,
        n,
        latency,
        "replay",
      ]);
    }
  });
}
export async function snapshot(db, id, minutes = 15) {
  const ch = await one(db, "SELECT * FROM channel WHERE id=$1", [id]),
    ts = now(),
    args = [id, ch.session];
  const rules = await policies(db, id);
  const totals = await one(
    db,
    `SELECT count(*) AS processed,count(*) FILTER(WHERE action<>'allow') AS violations,
 count(*) FILTER(WHERE status IN ('review','uncertain')) AS pending,count(*) FILTER(WHERE feedback='incorrect') AS incorrect,
 COALESCE(percentile_cont(.50) WITHIN GROUP(ORDER BY latency),0) AS p50,
 COALESCE(percentile_cont(.95) WITHIN GROUP(ORDER BY latency),0) AS p95,
 COALESCE(percentile_cont(.99) WITHIN GROUP(ORDER BY latency),0) AS p99,
 COALESCE(percentile_cont(.95) WITHIN GROUP(ORDER BY elapsed),0) AS end95,
 count(*) FILTER(WHERE created>$3)/10.0 AS mps FROM decision WHERE channel=$1 AND session=$2 AND source<>'playground'`,
    [...args, ts - 10000],
  );
  const step = minutes * 1000,
    origin = Math.floor(ts / step) * step - 59 * step;
  const points = await rows(
    db,
    `SELECT floor((created-$3)::numeric/$4)::int AS slot,count(*) AS volume,count(*) FILTER(WHERE action<>'allow') AS flagged
 FROM decision WHERE channel=$1 AND session=$2 AND created>=$3 AND source<>'playground' GROUP BY slot ORDER BY slot`,
    [...args, origin, step],
  );
  const series = Array.from({ length: 60 }, (_, i) => ({
    time: origin + i * step,
    volume: 0,
    flagged: 0,
  }));
  for (const p of points)
    if (series[p.slot])
      Object.assign(series[p.slot], {
        volume: Number(p.volume),
        flagged: Number(p.flagged),
      });
  const breakdown = await rows(
    db,
    `SELECT action,count(*) AS count,count(*) FILTER(WHERE status='success') AS executed FROM decision WHERE channel=$1 AND session=$2 AND source<>'playground' GROUP BY action`,
    args,
  );
  const queue = await one(
    db,
    `SELECT count(*) AS depth,COALESCE(min(received),$2::bigint) AS oldest FROM job WHERE channel=$1 AND state IN ('queued','leased')`,
    [id, ts],
  );
  const missed = await one(
    db,
    "SELECT count(*) FILTER(WHERE state='expired') AS expired,count(*) FILTER(WHERE state='error') AS errors,count(*) FILTER(WHERE state='oversize') AS oversize FROM job WHERE channel=$1 AND session=$2 AND state IN ('expired','error','oversize')",
    args,
  );
  const usage = await one(
    db,
    `SELECT COALESCE(sum(cost) FILTER(WHERE session=$2),0) AS cost, COALESCE(sum(uncertain_cost) FILTER(WHERE session=$2),0) AS uncertain_cost, COALESCE(sum(cost) FILTER(WHERE ts>$3),0) AS hourly,
 COALESCE(sum(cost) FILTER(WHERE ts>$4),0) AS monthly,count(*) FILTER(WHERE model LIKE 'jev%' AND ts>$5) AS rps,COALESCE(sum(tokens) FILTER(WHERE ts>$5),0) AS tps,
 count(*) FILTER(WHERE session=$2 AND outcome='error') AS errors,count(*) FILTER(WHERE session=$2) AS batches FROM usage WHERE channel=$1`,
    [
      ...args,
      ts - 3600000,
      Date.UTC(new Date(ts).getUTCFullYear(), new Date(ts).getUTCMonth(), 1),
      ts - 1000,
    ],
  );
  const recent = await rows(
    db,
    `SELECT ${decisionFeedFields} FROM decision d JOIN job j USING(channel,id) WHERE d.channel=$1 AND d.session=$2 AND d.source<>'playground' ORDER BY d.created DESC,d.id LIMIT 80`,
    args,
  );
  const pending = await rows(
    db,
    `SELECT ${decisionFeedFields} FROM decision d JOIN job j USING(channel,id) WHERE d.channel=$1 AND d.session=$2 AND d.status IN ('review','uncertain') ORDER BY d.created DESC LIMIT 100`,
    args,
  );
  const beat = await one(db, "SELECT max(ts) AS latest FROM heartbeat");
  const cfg = limits();
  return {
    channel: {
      id,
      name: ch.name,
      mode: ch.mode,
      provider:
        ch.mode === "simulation" && !syntheticGateway()
          ? "local-fixture"
          : settings(ch).model,
      version: ch.version,
      started: ch.started,
      stopped: ch.stopped,
      health: ch.health,
      connected: !!ch.vault,
      lastEvent: ch.last_event,
      onAir: streamIsLive(ch, ts),
      streamKnown:
        ch.stream_checked !== null && Number(ch.stream_checked) > ts - 150000,
      watchingStream: Boolean(ch.stream_subscription),
      approved: approved(id),
      settings: settings(ch),
      kickReady: kickCredentialsConfigured(),
      kickModeration: hasKickModeration(ch),
      gatewayOidc: (await gatewayOidcToken()).status,
    },
    receipt: await receiptSnapshot(db, ch),
    rules: rules.sort((a, b) => b.priority - a.priority),
    totals,
    breakdown,
    outcomes: await rows(
      db,
      "SELECT action,status,count(*) AS count FROM decision WHERE channel=$1 AND session=$2 AND source<>'playground' GROUP BY action,status ORDER BY count(*) DESC",
      args,
    ),
    usage,
    queue: {
      ...missed,
      depth: Number(queue.depth),
      oldest: ts - Number(queue.oldest),
    },
    series,
    recent,
    pending,
    worker: beat?.latest && ts - Number(beat.latest) < 12000,
    limits: {
      rps: cfg.rps,
      tps: cfg.tps,
      window: cfg.window,
      price: cfg.price,
    },
    ts,
  };
}
