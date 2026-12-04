import { syntheticGateway } from "./config.mjs";
import { one, rows } from "./db.mjs";
import {
  activeRules,
  liveProcessing,
  limits,
  now,
  settings,
  uid,
} from "./config.mjs";
import { fits, plan, sizeOf } from "./inference.mjs";

export const policies = async (db, id) =>
  (await rows(db, "SELECT body FROM policy WHERE channel=$1", [id])).map(
    (x) => x.body,
  );
export async function enqueue(tx, ch, messages, clock = now()) {
  if (!messages.length) return 0;
  await one(tx, "SELECT channel FROM inbox_gate WHERE channel=$1 FOR UPDATE", [
    ch.id,
  ]);
  const existing = await rows(
    tx,
    "SELECT id,event FROM job WHERE channel=$1 AND (id=ANY($2::text[]) OR event=ANY($3::text[]))",
    [ch.id, messages.map((m) => m.id), messages.map((m) => m.event)],
  );
  const ids = new Set(existing.map((j) => j.id)),
    events = new Set(existing.map((j) => j.event));
  messages = messages.filter((m) => {
    if (ids.has(m.id) || events.has(m.event)) return false;
    ids.add(m.id);
    events.add(m.event);
    return true;
  });
  if (!messages.length) return 0;
  const count = await one(
    tx,
    "SELECT count(*) AS n FROM job WHERE channel=$1 AND state IN ('leased','queued')",
    [ch.id],
  );
  if (Number(count.n) + messages.length > limits().cap)
    throw Object.assign(Error("queue_full"), {
      status: 503,
      code: "queue_full",
    });
  const fields = messages.map((m) => ({
    id: m.id,
    event: m.event,
    content: m.content,
    author: m.author,
    badges: m.badges ?? null,
    subject: m.subject,
    reply: m.reply,
    exempt: m.exempt,
    created: m.created,
    received: m.received ?? clock,
    deadline: Math.min(
      m.created + limits().deadline,
      clock + limits().deadline,
    ),
    source: m.source,
  }));
  const result = await rows(
    tx,
    `INSERT INTO job(channel,id,event,source,session,content,author,badges,subject,reply,exempt,created,received,deadline,version,available)
 SELECT $1,j.id,j.event,j.source,$2,j.content,j.author,j.badges,j.subject,j.reply,j.exempt,j.created,j.received,j.deadline,$3,$4
 FROM jsonb_to_recordset($5::jsonb) AS j(id text,event text,source text,content text,author text,badges jsonb,subject text,reply text,exempt boolean,created bigint,received bigint,deadline bigint)
 WHERE NOT EXISTS (SELECT 1 FROM optout o WHERE o.channel=$1 AND o.subject=j.subject) ON CONFLICT DO NOTHING RETURNING id`,
    [ch.id, ch.session, ch.version, clock, JSON.stringify(fields)],
  );
  return result.length;
}
export async function claim(db, clock = now()) {
  const cfg = limits();
  return db.tx(async (tx) => {
    await one(tx, "SELECT id FROM scheduler WHERE id='queue' FOR UPDATE");
    const ch = await one(
      tx,
      `SELECT c.* FROM channel c WHERE EXISTS(SELECT 1 FROM job j WHERE j.channel=c.id AND j.state IN ('queued','leased') AND j.available<=$1)
     ORDER BY served,id LIMIT 1 FOR UPDATE`,
      [clock],
    );
    if (!ch) return null;
    const candidates = await rows(
      tx,
      `SELECT * FROM job WHERE channel=$1 AND state IN ('queued','leased') AND available<=$2 ORDER BY received,id LIMIT $3`,
      [ch.id, clock, cfg.batch],
    );
    const first = candidates[0],
      rules = activeRules(await policies(tx, ch.id), clock);
    const stale = candidates.filter(
      (j) =>
        j.deadline <= clock ||
        j.version !== ch.version ||
        j.session !== ch.session ||
        (j.source === "live" && !liveProcessing(ch, clock)),
    );
    if (stale.length) {
      await tx.query(
        "UPDATE job SET state='expired' WHERE channel=$1 AND id=ANY($2::text[])",
        [ch.id, stale.map((j) => j.id)],
      );
      return { skip: true };
    }
    const cap = Math.min(
      cfg.batch,
      Math.max(1, Math.floor(cfg.questions / Math.max(1, rules.length))),
    );
    const external = first.source === "live" || syntheticGateway();
    const timeForBatch = Math.max(
      0,
      Math.min(cfg.window, Math.floor(800 - ch.latency)),
    );
    const window = Math.min(
      timeForBatch,
      Math.max(0, first.deadline - clock - ch.latency - 25),
    );
    if (candidates.length < cap && clock - first.received < window) {
      await tx.query("UPDATE channel SET served=$2 WHERE id=$1", [
        ch.id,
        clock,
      ]);
      return null;
    }
    const messages = [];
    for (const candidate of candidates.slice(0, cap)) {
      if (
        candidate.source !== first.source ||
        candidate.version !== first.version
      )
        break;
      const candidatePlan = plan(rules, [...messages, candidate], ch);
      if (
        !fits(candidatePlan) ||
        (external && sizeOf(candidatePlan).tokens > cfg.tps * (1 - cfg.reserve))
      )
        break;
      messages.push(candidate);
    }
    if (!messages.length) {
      await tx.query(
        "UPDATE job SET state='oversize' WHERE channel=$1 AND id=$2",
        [ch.id, first.id],
      );
      return { skip: true };
    }
    const lease = uid();
    await tx.query(
      "UPDATE job SET state='leased',lease=$3,available=$4,attempts=attempts+1 WHERE channel=$1 AND id=ANY($2::text[])",
      [ch.id, messages.map((j) => j.id), lease, clock + 15000],
    );
    await tx.query("UPDATE channel SET served=$2 WHERE id=$1", [ch.id, clock]);
    return { ch, rules, messages, request: plan(rules, messages, ch), lease };
  });
}
export async function reserve(tx, kind, ch, tokens, clock = now()) {
  const cfg = limits(),
    s = settings(ch);
  const gate = await one(
    tx,
    "SELECT cooldown FROM scheduler WHERE id=$1 FOR UPDATE",
    [kind],
  );
  if (gate.cooldown > clock) return null;
  const used = await one(
    tx,
    `SELECT count(*) FILTER(WHERE ts>$2) AS requests,COALESCE(sum(tokens) FILTER(WHERE ts>$2),0) AS tokens,
 count(*) FILTER(WHERE ts>$2 AND channel=$3) AS tenant,count(*) FILTER(WHERE active AND until_ms>$1) AS active,
 COALESCE(sum(cost) FILTER(WHERE active AND channel=$3 AND until_ms>$1),0) AS held FROM reservation WHERE kind=$4 AND (ts>$2 OR (active AND until_ms>$1))`,
    [clock, clock - 1000, ch.id, kind],
  );
  const rate = kind === "kick" ? cfg.kick : cfg.rps,
    margin = kind === "kick" ? 1 : 1 - cfg.reserve;
  if (
    used.requests >= Math.max(1, Math.floor(rate * margin)) ||
    used.tenant >= s.rps ||
    Number(used.tokens) + tokens > cfg.tps * margin ||
    used.active >= cfg.concurrency
  )
    return null;
  const cost = (tokens * cfg.price) / 1e6;
  if (kind === "jev") {
    const spent = await one(
      tx,
      "SELECT COALESCE(sum(cost+uncertain_cost),0) AS total FROM usage WHERE channel=$1 AND session=$2",
      [ch.id, ch.session],
    );
    if (Number(spent.total) + Number(used.held) + cost > s.budget) return null;
  }
  const id = uid();
  await tx.query(
    "INSERT INTO reservation(id,kind,channel,ts,until_ms,tokens,cost) VALUES($1,$2,$3,$4,$5,$6,$7)",
    [id, kind, ch.id, clock, clock + 15000, tokens, cost],
  );
  return id;
}
export async function finishReservation(tx, id, tokens) {
  if (id)
    await tx.query(
      "UPDATE reservation SET active=false,tokens=COALESCE($2,tokens) WHERE id=$1",
      [id, tokens ?? null],
    );
}
