import { startKickReceiptTest, stopKickReceiptTest } from "./kick.mjs";
import { gatewayTransport } from "./gateway-oidc.mjs";
import express from "express";
import { randomBytes, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import { one, rows } from "./db.mjs";
import {
  approved,
  hash,
  httpError,
  limits,
  now,
  ruleSchema,
  settingsSchema,
  sleep,
  uid,
} from "./config.mjs";
import { enqueue, policies } from "./queue.mjs";
import {
  callback,
  checkSubscription,
  reconcileLivestream,
  connect,
  disconnect,
  unseal,
  webhook,
} from "./kick.mjs";
import { review } from "./engine.mjs";
import { streams } from "./stream.mjs";
import { snapshot } from "./studio.mjs";
const loopback = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
export function operators() {
  return JSON.parse(process.env.OPERATORS || "[]");
}
export function isDemo() {
  return (
    process.env.NODE_ENV !== "production" &&
    !operators().length &&
    process.env.ENABLE_LIVE !== "true" &&
    !process.env.KICK_CLIENT_ID &&
    !process.env.DATABASE_URL
  );
}
function sessionCookie(req) {
  const cookies = req.headers.cookie || "";
  const m =
    /(?:^|;\s*)gato_session=([a-zA-Z0-9_-]{43})(?:;|$)/.exec(cookies) ??
    /(?:^|;\s*)vigia=([a-zA-Z0-9_-]{43})(?:;|$)/.exec(cookies);
  return m ? hash(m[1]) : "";
}
function owner(req) {
  if (req.role !== "owner") throw httpError(403, "owner_required");
}
export function application(db) {
  const app = express(),
    cached = new Map(),
    attempts = new Map();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    });
    if (req.path.startsWith("/api/")) res.set("Cache-Control", "no-store");
    next();
  });
  app.get("/healthz", (req, res) => res.json({ ok: true }));
  app.get("/readyz", async (req, res) => {
    const beat = await one(db, "SELECT max(ts) AS ts FROM heartbeat");
    const ok = Number(beat.ts) > now() - 15000;
    res.status(ok ? 200 : 503).json({ ready: ok });
  });
  app.post(
    "/api/kick/webhook",
    express.raw({ type: () => true, limit: "64kb" }),
    async (req, res) => {
      await webhook(db, req.headers, req.body);
      res.sendStatus(204);
    },
  );
  app.use("/api", express.json({ limit: "16kb" }));
  app.use("/api", (req, res, next) => {
    if (!["GET", "HEAD"].includes(req.method)) {
      const origin = process.env.APP_ORIGIN || "http://" + req.headers.host;
      if (
        req.headers.origin !== origin ||
        (req.headers["x-gato-request"] ?? req.headers["x-vigia-request"]) !==
          "1" ||
        !req.is("application/json")
      )
        throw httpError(403, "origin");
    }
    next();
  });
  async function login(req, res, actor, memberships) {
    const key = randomBytes(32).toString("base64url");
    await db.query("INSERT INTO login_session VALUES($1,$2,$3::jsonb,$4)", [
      hash(key),
      actor,
      JSON.stringify(memberships),
      now() + 8 * 3600000,
    ]);
    res.cookie("gato_session", key, {
      httpOnly: true,
      sameSite: "lax",
      secure:
        process.env.NODE_ENV === "production" ||
        process.env.APP_ORIGIN?.startsWith("https:"),
      path: "/",
    });
    return { hash: hash(key), actor, memberships };
  }
  app.post("/api/login", async (req, res) => {
    const ip = req.socket.remoteAddress,
      ts = now();
    const hits = (attempts.get(ip) || []).filter((n) => n > ts - 60000);
    if (hits.length >= 10) throw httpError(429, "login_throttle");
    hits.push(ts);
    attempts.set(ip, hits);
    const { key } = z
      .object({ key: z.string().min(1).max(512) })
      .parse(req.body);
    const op = operators().find(
      (o) =>
        o.keyHash?.length === 64 &&
        timingSafeEqual(Buffer.from(hash(key)), Buffer.from(o.keyHash)),
    );
    if (!op) throw httpError(401, "invalid_login");
    await login(req, res, op.name, op.channels);
    res.json({ ok: true });
  });
  app.use("/api", async (req, res, next) => {
    let sess = await one(
      db,
      "SELECT * FROM login_session WHERE hash=$1 AND expiry>$2",
      [sessionCookie(req), now()],
    );
    if (
      !sess &&
      isDemo() &&
      loopback.test(req.headers.host || "") &&
      ["::1", "127.0.0.1", "::ffff:127.0.0.1"].includes(
        req.socket.remoteAddress,
      ) &&
      req.path === "/session"
    ) {
      sess = await login(req, res, "Operador local", {
        "canal-demo": "owner",
        studio: "owner",
      });
    }
    if (!sess) throw httpError(401, "sign_in");
    if (!isDemo()) {
      const op = operators().find((o) => o.name === sess.actor);
      if (!op) throw httpError(401, "sign_in");
      sess.memberships = op.channels;
    }
    req.session = sess;
    next();
  });
  app.get("/api/session", async (req, res) =>
    res.json({
      actor: req.session.actor,
      channels: Object.entries(req.session.memberships).map(([id, role]) => ({
        id,
        role,
      })),
      demo: isDemo(),
    }),
  );
  app.post("/api/logout", async (req, res) => {
    await db.query("DELETE FROM login_session WHERE hash=$1", [
      req.session.hash,
    ]);
    res.clearCookie("gato_session");
    res.clearCookie("vigia");
    res.json({ ok: true });
  });
  app.get("/api/kick/callback", async (req, res) => {
    await callback(
      db,
      req.session,
      String(req.query.state || ""),
      String(req.query.code || ""),
    );
    res.redirect("/configuracion/");
  });
  app.use("/api/ch/:id", async (req, res, next) => {
    const id = req.params.id;
    req.role = Object.hasOwn(req.session.memberships, id)
      ? req.session.memberships[id]
      : null;
    if (!["owner", "moderator", "viewer"].includes(req.role))
      throw httpError(403, "channel_access");
    if (req.method !== "GET" && req.role === "viewer")
      throw httpError(403, "read_only");
    req.ch = await one(db, "SELECT * FROM channel WHERE id=$1", [id]);
    if (!req.ch) throw httpError(404, "channel_missing");
    if (req.method !== "GET") cached.clear();
    next();
  });
  const route = "/api/ch/:id";
  app.get(
    route + "/events",
    streams(db, async (client, id) => {
      const sess = await one(
        db,
        "SELECT actor,memberships FROM login_session WHERE hash=$1 AND expiry>$2",
        [client.session.hash, now()],
      );
      const member =
        sess &&
        (isDemo()
          ? sess.memberships
          : operators().find((op) => op.name === sess.actor)?.channels);
      return member && ["owner", "moderator", "viewer"].includes(member[id]);
    }),
  );
  app.get(route + "/state", async (req, res) => {
    const range = Number(req.query.range || 15);
    if (![5, 15, 60].includes(range)) throw httpError(400, "range");
    const k = req.ch.id + ":" + range,
      hit = cached.get(k);
    if (hit && now() - hit.ts < 850) return res.json(hit);
    const data = await snapshot(db, req.ch.id, range);
    cached.set(k, data);
    res.json(data);
  });
  app.get(route + "/history", async (req, res) => {
    const q = z
      .object({
        action: z
          .enum(["allow", "review", "delete", "timeout", "ban", ""])
          .default(""),
        rule: z.string().max(80).default(""),
        min: z.coerce.number().min(0).max(1).default(0),
        review: z.enum(["true", "false"]).default("false"),
        before: z.coerce
          .number()
          .int()
          .positive()
          .default(Number.MAX_SAFE_INTEGER),
        last: z.string().max(128).default(""),
      })
      .parse(req.query);
    const values = await rows(
      db,
      `SELECT d.*,j.author,j.content,j.reply,j.badges FROM decision d JOIN job j USING(channel,id) WHERE d.channel=$1 AND d.session=$2 AND d.source<>'playground'
 AND ($3='' OR d.action=$3) AND ($4='' OR d.rule=$4) AND d.confidence>=$5 AND (NOT $6::boolean OR d.status IN ('review','uncertain'))
 AND (d.created,d.id)<($7::bigint,$8::text) ORDER BY d.created DESC,d.id DESC LIMIT 51`,
      [
        req.ch.id,
        req.ch.session,
        q.action,
        q.rule,
        q.min,
        q.review === "true",
        q.before,
        q.last,
      ],
    );
    res.json({ items: values.slice(0, 50), more: values.length > 50 });
  });
  app.post(route + "/rules", async (req, res) => {
    owner(req);
    const input = z
      .object({
        version: z.number().int(),
        operation: z.enum(["save", "delete"]),
        id: z.string().max(80),
        rule: ruleSchema.optional(),
      })
      .parse(req.body);
    await db.tx(async (tx) => {
      await one(
        tx,
        "SELECT channel FROM action_gate WHERE channel=$1 FOR UPDATE",
        [req.ch.id],
      );
      const current = await one(
        tx,
        "SELECT version FROM channel WHERE id=$1 FOR UPDATE",
        [req.ch.id],
      );
      if (current.version !== input.version)
        throw httpError(409, "policy_conflict");
      if (input.operation === "delete") {
        await tx.query("DELETE FROM policy WHERE channel=$1 AND id=$2", [
          req.ch.id,
          input.id,
        ]);
      } else {
        if (!input.rule || input.rule.id !== input.id)
          throw httpError(400, "invalid_rule");
        const existing = await policies(tx, req.ch.id);
        if (existing.length >= 24 && !existing.some((x) => x.id === input.id))
          throw httpError(409, "rule_limit");
        await tx.query(
          "INSERT INTO policy(channel,id,body) VALUES($1,$2,$3::jsonb) ON CONFLICT(channel,id) DO UPDATE SET body=excluded.body",
          [req.ch.id, input.id, JSON.stringify(input.rule)],
        );
      }
      await tx.query("UPDATE channel SET version=version+1 WHERE id=$1", [
        req.ch.id,
      ]);
      await tx.query(
        "UPDATE decision SET status='expired' WHERE channel=$1 AND status IN ('review','pending')",
        [req.ch.id],
      );
    });
    res.json({ ok: true });
  });
  app.post(route + "/play", async (req, res) => {
    const { message, reply } = z
      .object({
        message: z.string().trim().min(1).max(1600),
        reply: z.string().max(240).optional(),
      })
      .parse(req.body);
    const id = uid(),
      t = now();
    await db.tx((tx) =>
      enqueue(tx, req.ch, [
        {
          id,
          event: id,
          source: "playground",
          content: message,
          reply: reply || null,
          subject: null,
          author: null,
          created: t,
          received: t,
          exempt: false,
        },
      ]),
    );
    for (let i = 0; i < 70; i++) {
      const row = await one(
        db,
        "SELECT d.*,j.content,j.reply FROM decision d JOIN job j USING(channel,id) WHERE d.channel=$1 AND d.id=$2",
        [req.ch.id, id],
      );
      if (row) return res.json(row);
      const j = await one(
        db,
        "SELECT state FROM job WHERE channel=$1 AND id=$2",
        [req.ch.id, id],
      );
      if (["error", "expired", "oversize"].includes(j?.state)) break;
      await sleep(100);
    }
    throw httpError(503, "evaluation_unavailable");
  });
  app.get(route + "/batch/:id", async (req, res) => {
    const u = await one(
      db,
      "SELECT u.model,u.count,u.tokens,u.cost,u.ms,u.outcome FROM usage u JOIN decision d ON u.id=d.batch AND u.channel=d.channel WHERE d.channel=$1 AND d.id=$2",
      [req.ch.id, req.params.id],
    );
    if (!u) throw httpError(404, "batch_missing");
    const history = await one(
      db,
      "SELECT h.rules,d.rule FROM policy_history h JOIN decision d ON d.channel=h.channel AND d.version=h.version WHERE d.channel=$1 AND d.id=$2",
      [req.ch.id, req.params.id],
    );
    res.json({
      ...u,
      ruleDetail: history?.rules.find((r) => r.id === history.rule) || null,
    });
  });
  app.post(route + "/decision", async (req, res) => {
    const input = z
      .object({
        id: z.string().max(128),
        op: z.enum([
          "correct",
          "incorrect",
          "approve",
          "reject",
          "reverse",
          "confirmed",
          "absent",
        ]),
      })
      .parse(req.body);
    if (["correct", "incorrect"].includes(input.op)) {
      const r = await one(
        db,
        "UPDATE decision SET feedback=$3 WHERE channel=$1 AND id=$2 RETURNING id",
        [req.ch.id, input.id, input.op],
      );
      if (!r) throw httpError(404, "decision_missing");
    } else
      await db.tx(async (tx) => {
        await review(tx, req.ch, input.id, input.op);
        await tx.query("INSERT INTO operator_event VALUES($1,$2,$3,$4,$5)", [
          req.ch.id,
          input.id,
          req.session.actor,
          input.op,
          now(),
        ]);
      });
    res.json({ ok: true });
  });
  app.post(route + "/stop", async (req, res) => {
    const { stopped, confirm } = z
      .object({ stopped: z.boolean(), confirm: z.boolean().optional() })
      .parse(req.body);
    if (!stopped) {
      owner(req);
      if (confirm !== true) throw httpError(400, "confirm_required");
    }
    await db.tx(async (tx) => {
      await one(
        tx,
        "SELECT channel FROM action_gate WHERE channel=$1 FOR UPDATE",
        [req.ch.id],
      );
      await tx.query("UPDATE channel SET stopped=$2 WHERE id=$1", [
        req.ch.id,
        stopped,
      ]);
      if (stopped)
        await tx.query(
          "UPDATE decision SET status='stopped' WHERE channel=$1 AND status='pending'",
          [req.ch.id],
        );
    });
    res.json({ ok: true });
  });
  app.post(route + "/receipt-test", async (req, res) => {
    owner(req);
    const { operation } = z
      .object({ operation: z.enum(["start", "stop"]) })
      .parse(req.body);
    if (operation === "start") await startKickReceiptTest(db, req.ch.id);
    else await stopKickReceiptTest(db, req.ch.id, true);
    res.json({ ok: true });
  });
  app.post(route + "/automation", async (req, res) => {
    owner(req);
    if (req.body.confirm !== true) throw httpError(400, "confirm_required");
    if (!approved(req.ch.id))
      throw httpError(403, "transfer_approval_required");
    const transport = await gatewayTransport();
    if (
      !transport.token ||
      (process.env.NODE_ENV === "production" && !process.env.GATEWAY_RELAY_URL)
    )
      throw httpError(409, "live_configuration_missing");
    if (process.env.GATEWAY_RELAY_URL) {
      try {
        const probe = await fetch(transport.url, {
          method: "HEAD",
          redirect: "error",
          headers: { authorization: "Bearer " + transport.token },
          signal: AbortSignal.timeout(4000),
        });
        if (probe.status !== 204) throw Error("relay_unavailable");
      } catch {
        throw httpError(409, "live_configuration_missing");
      }
    }
    await db.tx(async (tx) => {
      await one(
        tx,
        "SELECT channel FROM action_gate WHERE channel=$1 FOR UPDATE",
        [req.ch.id],
      );
      const current = await one(
        tx,
        "SELECT * FROM channel WHERE id=$1 FOR UPDATE",
        [req.ch.id],
      );
      if (!current.vault) throw httpError(409, "kick_disconnected");
      if (current.receipt_until)
        throw httpError(409, "receipt_already_pending");
      const scope = unseal(current.vault).scope.split(" ");
      if (
        !["moderation:ban", "moderation:chat_message:manage"].every(
          (permission) => scope.includes(permission),
        )
      )
        throw httpError(409, "reconnect_with_actions");
      if (current.mode !== "autonomous")
        await tx.query(
          "UPDATE channel SET mode='autonomous',stopped=false,version=version+1,session=$2,started=$3,stream_started=NULL,stream_checked=NULL,stream_event_at=0 WHERE id=$1",
          [current.id, uid(), now()],
        );
    });
    try {
      await reconcileLivestream(db, req.ch.id);
      await checkSubscription(db, req.ch.id);
    } catch {
      await db.query("UPDATE channel SET health='degraded' WHERE id=$1", [
        req.ch.id,
      ]);
    }
    res.json({ ok: true });
  });
  app.post(route + "/settings", async (req, res) => {
    owner(req);
    const s = settingsSchema.strict().parse(req.body);
    await db.tx(async (tx) => {
      await one(
        tx,
        "SELECT channel FROM action_gate WHERE channel=$1 FOR UPDATE",
        [req.ch.id],
      );
      await tx.query(
        "UPDATE channel SET settings=$2::jsonb,version=version+1 WHERE id=$1",
        [req.ch.id, JSON.stringify(s)],
      );
      await tx.query(
        "UPDATE decision SET status='expired' WHERE channel=$1 AND status IN ('pending','review')",
        [req.ch.id],
      );
    });
    res.json({ ok: true });
  });
  app.post(route + "/connect", async (req, res) => {
    owner(req);
    const { actions } = z.object({ actions: z.boolean() }).parse(req.body);
    res.json({ url: await connect(db, req.ch, req.session.hash, actions) });
  });
  app.post(route + "/disconnect", async (req, res) => {
    owner(req);
    await disconnect(db, req.ch.id);
    res.json({ ok: true });
  });
  app.post(route + "/privacy", async (req, res) => {
    owner(req);
    const { subject, optout } = z
      .object({ subject: z.string().regex(/^\d{1,16}$/), optout: z.boolean() })
      .parse(req.body);
    await db.tx(async (tx) => {
      await one(
        tx,
        "SELECT channel FROM action_gate WHERE channel=$1 FOR UPDATE",
        [req.ch.id],
      );
      await one(tx, "SELECT id FROM channel WHERE id=$1 FOR UPDATE", [
        req.ch.id,
      ]);
      await tx.query(
        "DELETE FROM kick_receipt WHERE channel=$1 AND EXISTS (SELECT 1 FROM channel WHERE id=$1 AND broadcaster::text=$2)",
        [req.ch.id, subject],
      );
      if (optout)
        await tx.query(
          "INSERT INTO optout VALUES($1,$2) ON CONFLICT DO NOTHING",
          [req.ch.id, subject],
        );
      await tx.query("DELETE FROM job WHERE channel=$1 AND subject=$2", [
        req.ch.id,
        subject,
      ]);
      await tx.query(
        "UPDATE job SET reply=NULL WHERE channel=$1 AND reply IS NOT NULL",
        [req.ch.id],
      );
    });
    res.json({ ok: true });
  });
  app.use("/api", (req, res) => res.status(404).json({ error: "missing" }));
  app.use(express.static(path.resolve("out"), { extensions: ["html"] }));
  app.use((error, req, res, next) => {
    const status = error instanceof z.ZodError ? 400 : error.status || 500;
    res.status(status >= 400 && status <= 599 ? status : 500).json({
      error:
        error instanceof z.ZodError
          ? "invalid_input"
          : error.code && /^[a-z_0-9]+$/.test(error.code)
            ? error.code
            : "request_failed",
    });
  });
  return app;
}
