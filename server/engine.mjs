import { syntheticGateway } from "./config.mjs";
import { one, rows } from "./db.mjs";
import {
  activeRules,
  approved,
  liveProcessing,
  grantCurrent,
  httpError,
  limits,
  now,
  settings,
  uid,
} from "./config.mjs";
import { claim, finishReservation, policies, reserve } from "./queue.mjs";
import {
  jevProvider,
  mockProvider,
  resolve,
  retryDelay,
  sizeOf,
} from "./inference.mjs";
import { access, executeKick } from "./kick.mjs";

function disposition(ch, j, d) {
  if (j.exempt) return "exempt";
  if (d.action === "allow") return "allowed";
  if (j.source === "playground") return "tested";
  if (j.source === "simulation")
    return d.action === "review" || d.action === "ban" ? "review" : "simulated";
  if (ch.mode === "shadow") return d.action === "review" ? "review" : "shadow";
  if (ch.stopped) return "stopped";
  if (
    d.action === "review" ||
    d.action === "ban" ||
    ch.mode === "assisted" ||
    !settings(ch).allowed.includes(d.action)
  )
    return "review";
  return ch.mode === "autonomous" ? "pending" : "expired";
}
export async function saveBatch(
  tx,
  batch,
  result,
  latency,
  clock = now(),
  batchId = uid(),
) {
  const { ch, messages, rules } = batch;
  await tx.query(
    "INSERT INTO policy_history VALUES($1,$2,$3::jsonb) ON CONFLICT DO NOTHING",
    [ch.id, ch.version, JSON.stringify(rules)],
  );
  const cost = (result.tokens * limits().price) / 1e6;
  const values = messages.map((j, i) => {
    const d = resolve(rules, result.scores[i], settings(ch).floor);
    return {
      id: j.id,
      session: j.session,
      source: j.source,
      ...d,
      status: disposition(ch, j, d),
      version: j.version,
      model: result.model,
      latency,
      elapsed: Math.max(0, clock - j.received),
      created: j.created,
      cost: cost / messages.length,
    };
  });
  await tx.query(
    `INSERT INTO decision(channel,id,session,source,rule,matched,confidence,action,status,version,model,latency,elapsed,created,minutes,cost,batch)
 SELECT $1,v.id,v.session,v.source,v.rule,v.matched,v.confidence,v.action,v.status,v.version,v.model,v.latency,v.elapsed,v.created,v.minutes,v.cost,$2
 FROM jsonb_to_recordset($3::jsonb) AS v(id text,session text,source text,rule text,matched jsonb,confidence float8,action text,status text,version int,model text,latency int,elapsed int,created bigint,minutes int,cost float8)
 ON CONFLICT DO NOTHING`,
    [ch.id, batchId, JSON.stringify(values)],
  );
  await tx.query(
    "UPDATE job SET state='done',lease=NULL WHERE channel=$1 AND id=ANY($2::text[])",
    [ch.id, messages.map((m) => m.id)],
  );
}
export async function processOne(db, options = {}) {
  const clock = options.clock || now,
    batch = await claim(db, clock());
  if (!batch) return false;
  if (batch.skip) return true;
  const { ch, messages, rules, request, lease } = batch,
    ids = messages.map((j) => j.id);
  const live = messages[0].source === "live";
  const provider =
    options.provider ||
    (live || syntheticGateway() ? jevProvider : mockProvider);
  const external = provider.name === "jev",
    started = performance.now(),
    timestamp = clock();
  let ticket = null;
  async function defer(delay, state = "queued") {
    await db.query(
      "UPDATE job SET state=$4,available=$3,lease=NULL WHERE channel=$1 AND lease=$2",
      [ch.id, lease, clock() + Math.ceil(delay), state],
    );
  }
  if (
    live &&
    (!liveProcessing(ch, clock()) ||
      !grantCurrent(ch) ||
      provider === mockProvider)
  ) {
    await defer(0, "expired");
    return true;
  }
  try {
    if (external) {
      ticket = await db.tx((tx) =>
        reserve(tx, "jev", ch, sizeOf(request).tokens, timestamp),
      );
      if (!ticket) {
        await defer(80);
        return false;
      }
    }
    const valid = await one(
      db,
      `SELECT count(*) AS n FROM job j JOIN channel c ON c.id=j.channel WHERE j.channel=$1 AND j.lease=$2 AND c.version=j.version AND c.session=j.session AND j.deadline>$3
      AND (NOT $4::boolean OR (c.stream_started IS NOT NULL AND c.stream_checked>$3::bigint-150000 AND NOT c.stopped AND c.mode='autonomous'))`,
      [ch.id, lease, clock(), live],
    );
    if (Number(valid.n) !== messages.length) {
      await defer(0, "expired");
      return true;
    }
    const remaining = Math.min(...messages.map((m) => m.deadline)) - clock();
    const result = rules.length
      ? await provider.evaluate({
          rules,
          messages,
          request,
          signal: AbortSignal.timeout(Math.max(1, Math.min(12000, remaining))),
        })
      : { model: "empty-policy", scores: messages.map(() => []), tokens: 0 };
    const latency = Math.round(performance.now() - started),
      end = clock(),
      batchId = uid();
    await db.tx(async (tx) => {
      const current = await one(
        tx,
        "SELECT * FROM channel WHERE id=$1 FOR UPDATE",
        [ch.id],
      );
      await finishReservation(tx, ticket, result.tokens);
      await tx.query(
        "INSERT INTO usage VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
        [
          batchId,
          ch.id,
          ch.session,
          end,
          result.model,
          messages.length,
          result.tokens,
          (result.tokens * limits().price) / 1e6,
          latency,
          "ok",
        ],
      );
      const validJobs = await rows(
        tx,
        "SELECT id FROM job WHERE channel=$1 AND lease=$2 AND deadline>$3",
        [ch.id, lease, end],
      );
      const outdated =
        current.version !== ch.version ||
        current.session !== ch.session ||
        rules.some((r) => r.expires && r.expires <= end) ||
        validJobs.length !== ids.length ||
        (live && !liveProcessing(current, end));
      if (outdated) {
        await tx.query(
          "UPDATE job SET state='expired' WHERE channel=$1 AND lease=$2",
          [ch.id, lease],
        );
        return;
      }
      await saveBatch(
        tx,
        { ...batch, ch: current },
        result,
        latency,
        end,
        batchId,
      );
      await tx.query("UPDATE channel SET latency=$2 WHERE id=$1", [
        ch.id,
        Math.round(ch.latency * 0.75 + latency * 0.25),
      ]);
    });
  } catch (e) {
    const transient =
      [429, 529, 502, 503, 504].includes(e.providerStatus) ||
      ["TimeoutError", "TypeError", "AbortError"].includes(e.name);
    const delay = Math.ceil(
      e.delay || retryDelay(null, messages[0].attempts + 1),
    );
    await db.tx(async (tx) => {
      // Keep the token reservation when billing is unknown after a lost response.
      if (!external || e.providerStatus)
        await finishReservation(tx, ticket, null);
      if ([429, 529].includes(e.providerStatus))
        await tx.query(
          "UPDATE scheduler SET cooldown=GREATEST(cooldown,$1) WHERE id='jev'",
          [clock() + delay],
        );
      const unknownCost =
        external && !e.providerStatus
          ? (sizeOf(request).tokens * limits().price) / 1e6
          : 0;
      await tx.query(
        "INSERT INTO usage VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
        [
          uid(),
          ch.id,
          ch.session,
          clock(),
          provider.name,
          messages.length,
          0,
          0,
          Math.round(performance.now() - started),
          "error",
          unknownCost,
        ],
      );
      const again =
        transient &&
        messages[0].attempts < 3 &&
        clock() + delay < Math.min(...messages.map((j) => j.deadline));
      await tx.query(
        "UPDATE job SET state=$3,available=$4,lease=NULL WHERE channel=$1 AND lease=$2",
        [ch.id, lease, again ? "queued" : "error", clock() + delay],
      );
    });
  }
  return true;
}

export async function dispatch(db, send = executeKick, getToken = access) {
  // Mark the send durably before crossing the network. A crash becomes uncertain.
  const item = await db.tx(async (tx) => {
    const candidate = await one(
      tx,
      `SELECT channel,id FROM decision WHERE status IN ('pending','reverse_pending') AND retry_at<=$1 ORDER BY created LIMIT 1`,
      [now()],
    );
    if (!candidate) return null;
    const ch = await one(tx, "SELECT * FROM channel WHERE id=$1 FOR UPDATE", [
      candidate.channel,
    ]);
    const d = await one(
      tx,
      "SELECT * FROM decision WHERE channel=$1 AND id=$2 AND status IN ('pending','reverse_pending') FOR UPDATE",
      [ch.id, candidate.id],
    );
    if (!d) return null;
    const j = await one(tx, "SELECT * FROM job WHERE channel=$1 AND id=$2", [
      ch.id,
      d.id,
    ]);
    const finish = async (status, reason) => {
      await tx.query(
        "UPDATE decision SET status=$3,reason=$4 WHERE channel=$1 AND id=$2",
        [ch.id, d.id, status, reason],
      );
      return null;
    };
    const reverse = d.status === "reverse_pending";
    if (
      !grantCurrent(ch) ||
      !approved(ch.id) ||
      j.source !== "live" ||
      (!reverse && !liveProcessing(ch))
    )
      return finish("expired", "mode");
    if (!reverse) {
      if (
        ch.stopped ||
        ch.version !== d.version ||
        j.exempt ||
        settings(ch).trusted.includes(j.subject) ||
        ch.session !== j.session ||
        now() > (d.approved ? j.received + 300000 : j.deadline)
      )
        return finish("expired", "guard");
      const rule = activeRules(await policies(tx, ch.id)).find(
        (x) => x.id === d.rule,
      );
      if (
        !rule ||
        rule.action !== d.action ||
        d.confidence < Math.max(rule.threshold, settings(ch).floor)
      )
        return finish("expired", "policy");
      if (
        !d.approved &&
        (d.action === "ban" ||
          ch.mode !== "autonomous" ||
          !settings(ch).allowed.includes(d.action))
      )
        return finish("review", "approval");
      if (["timeout", "ban"].includes(d.action)) {
        const existing = await one(
          tx,
          `SELECT d.id FROM decision d JOIN job j USING(channel,id) WHERE d.channel=$1 AND j.subject=$2 AND d.id<>$3 AND d.action IN ('ban','timeout') AND
      (d.status IN ('sending','uncertain','reversing','reverse_pending') OR (d.status='success' AND (d.action='ban' OR d.dispatched+d.minutes::bigint*60000>$4))) LIMIT 1`,
          [ch.id, j.subject, d.id, now()],
        );
        if (existing) return finish("suppressed", "existing_sanction");
      }
      const recent = await one(
        tx,
        "SELECT count(*) AS n FROM decision WHERE channel=$1 AND dispatched>$2",
        [ch.id, now() - 60000],
      );
      if (Number(recent.n) >= Number(process.env.SANCTIONS_PER_MINUTE || 12)) {
        await tx.query("UPDATE channel SET stopped=true WHERE id=$1", [ch.id]);
        return finish("stopped", "circuit_breaker");
      }
    }
    const ticket = await reserve(tx, "kick", ch, 0);
    if (!ticket) {
      await tx.query(
        "UPDATE decision SET retry_at=$3 WHERE channel=$1 AND id=$2",
        [ch.id, d.id, now() + 150],
      );
      return null;
    }
    let token;
    try {
      token = await getToken(tx, ch);
    } catch {
      await finishReservation(tx, ticket, 0);
      return finish("failed", "kick_auth");
    }
    if (!reverse && !d.approved && now() > j.deadline) {
      await finishReservation(tx, ticket, 0);
      return finish("expired", "deadline");
    }
    await tx.query(
      "UPDATE decision SET status=$3,dispatched=$4,attempts=attempts+1 WHERE channel=$1 AND id=$2",
      [ch.id, d.id, reverse ? "reversing" : "sending", now()],
    );
    return { ch, j, d, ticket, token: token.access_token, reverse };
  });
  if (!item) return false;
  const { ch, j, d, ticket, token, reverse } = item;
  let status = reverse ? "reversed" : "success",
    delay = 0,
    reason = null;
  try {
    await db.tx(async (tx) => {
      await one(
        tx,
        "SELECT channel FROM action_gate WHERE channel=$1 FOR SHARE",
        [ch.id],
      );
      const last = await one(tx, "SELECT * FROM channel WHERE id=$1", [ch.id]);
      const currentJob = await one(
        tx,
        "SELECT id FROM job WHERE channel=$1 AND id=$2",
        [ch.id, j.id],
      );
      const currentRule = reverse
        ? null
        : activeRules(await policies(tx, ch.id)).find((r) => r.id === d.rule);
      if (
        !currentJob ||
        !grantCurrent(last) ||
        !approved(ch.id) ||
        (!reverse && !liveProcessing(last)) ||
        (!reverse &&
          (!currentRule ||
            last.stopped ||
            last.version !== d.version ||
            now() > (d.approved ? j.received + 300000 : j.deadline)))
      )
        status = "expired";
      else await send(ch, j, d, token, reverse);
    });
  } catch (e) {
    reason =
      (reverse ? "reverse_" : "") +
      (e.providerStatus ? "kick_" + e.providerStatus : "transport_unknown");
    if (e.providerStatus === 429) {
      delay = Math.ceil(e.delay || 1000);
      status =
        d.attempts < 3 ? (reverse ? "reverse_pending" : "pending") : "failed";
    } else
      status =
        e.providerStatus >= 400 && e.providerStatus < 500
          ? "failed"
          : "uncertain";
  }
  await db.tx(async (tx) => {
    await finishReservation(tx, ticket, 0);
    if (delay)
      await tx.query(
        "UPDATE scheduler SET cooldown=GREATEST(cooldown,$1) WHERE id='kick'",
        [now() + delay],
      );
    await tx.query(
      "UPDATE decision SET status=$3,retry_at=$4,reason=$5 WHERE channel=$1 AND id=$2 AND status=$6",
      [
        ch.id,
        d.id,
        status,
        now() + delay,
        reason,
        reverse ? "reversing" : "sending",
      ],
    );
  });
  return true;
}
export async function review(tx, ch, id, operation) {
  const d = await one(
    tx,
    "SELECT * FROM decision WHERE channel=$1 AND id=$2 FOR UPDATE",
    [ch.id, id],
  );
  if (!d) throw httpError(404, "decision_missing");
  let status;
  if (operation === "confirmed" || operation === "absent") {
    if (d.status !== "uncertain") throw httpError(409, "not_uncertain");
    const undo = d.reason?.startsWith("reverse_");
    status =
      operation === "confirmed"
        ? undo
          ? "reversed"
          : "success"
        : undo
          ? "success"
          : "failed";
  } else if (operation === "reverse") {
    if (
      !["success", "simulated"].includes(d.status) ||
      !["timeout", "ban"].includes(d.action)
    )
      throw httpError(409, "not_reversible");
    status = d.source === "simulation" ? "reversed" : "reverse_pending";
  } else {
    if (
      d.status !== "review" ||
      d.version !== ch.version ||
      d.session !== ch.session
    )
      throw httpError(409, "review_stale");
    status =
      operation === "reject"
        ? "rejected"
        : d.action === "review"
          ? "reviewed"
          : d.source === "simulation"
            ? "simulated"
            : "pending";
  }
  await tx.query(
    "UPDATE decision SET status=$3,approved=$4 WHERE channel=$1 AND id=$2",
    [ch.id, id, status, operation === "approve"],
  );
}
