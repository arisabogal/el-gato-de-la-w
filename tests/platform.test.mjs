import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign, randomBytes } from "node:crypto";
import { once } from "node:events";
import { database, one, rows } from "../server/db.mjs";
import { uid, now, activeRules, settings } from "../server/config.mjs";
import { createChannel, snapshot } from "../server/studio.mjs";
import { presets, synthetic } from "../server/fixtures.mjs";
import { enqueue, claim, reserve } from "../server/queue.mjs";
import { processOne, dispatch, review } from "../server/engine.mjs";
import {
  actionRequest,
  authenticateWebhook,
  webhook,
  seal,
  unseal,
  access,
  connect,
  callback,
} from "../server/kick.mjs";
import {
  fits,
  plan,
  parseAnswers,
  resolve,
  mockProvider,
  retryDelay,
  localCacheKey,
} from "../server/inference.mjs";
import { maintain } from "../server/worker.mjs";
import { application } from "../server/http.mjs";
let db, ch;
const originalFetch = globalThis.fetch;
const getCh = () => one(db, "SELECT * FROM channel WHERE id='a'");
const provider = { ...mockProvider, name: "contract-double" };
before(async () => {
  if (
    process.env.TEST_DATABASE_URL &&
    !/^postgres(?:ql)?:\/\/[^/]*@(127\.0\.0\.1|localhost):\d+\/el_gato_de_la_w_test$/.test(
      process.env.TEST_DATABASE_URL,
    )
  )
    throw Error(
      "An isolated loopback el_gato_de_la_w_test database is required.",
    );
  db = await database(process.env.TEST_DATABASE_URL || "", "memory://");
});
after(async () => {
  await db.close();
  globalThis.fetch = originalFetch;
});
beforeEach(async () => {
  globalThis.fetch = () => {
    throw Error("External transport disabled in tests");
  };
  Object.assign(process.env, {
    ENABLE_LIVE: "true",
    GATEWAY_TRANSFER_APPROVALS: '{"a":"test-fixture"}',
    CREDENTIAL_KEY: randomBytes(32).toString("base64"),
    BATCH_WINDOW_MS: "0",
    KICK_RPS: "20",
    KICK_CLIENT_ID: "test-app",
    KICK_CLIENT_SECRET: "test-secret",
    APP_ORIGIN: "http://localhost:4317",
    SANCTIONS_PER_MINUTE: "12",
  });
  await db.query(
    "TRUNCATE channel,reservation,oauth,login_session,heartbeat CASCADE",
  );
  await db.query("UPDATE scheduler SET cooldown=0");
  await createChannel(db, "a", "Fixture A");
  await createChannel(db, "b", "Fixture B");
  ch = await getCh();
});
const grant = () => ({
  access_token: "synthetic-access",
  refresh_token: "synthetic-refresh",
  scope:
    "channel:read events:subscribe moderation:chat_message:manage moderation:ban",
  expiry: now() + 600000,
});
async function live(mode = "autonomous") {
  await db.query(
    "UPDATE channel SET broadcaster=71,subscription='sub',mode=$1,vault=$2,settings=$3::jsonb,grant_checked=$4,stream_started=$4::bigint-1000,stream_checked=$4 WHERE id='a'",
    [
      mode,
      seal(grant()),
      JSON.stringify({ ...settings(ch), allowed: ["delete", "timeout"] }),
      now(),
    ],
  );
  ch = await getCh();
}
async function add(content, source = "simulation", subject = "84", more = {}) {
  const m = { ...synthetic(ch, 1), content, source, subject, ...more };
  await db.tx((tx) => enqueue(tx, ch, [m]));
  return m;
}
const decision = (id) =>
  one(db, "SELECT * FROM decision WHERE channel=$1 AND id=$2", [ch.id, id]);
test("typed questions isolate viewers and omit identifiers", () => {
  const msg = [
    { content: "viewer A", author: "PRIVATE_USER" },
    { content: "viewer B", reply: "parent" },
  ];
  const q = plan(presets, msg, ch);
  assert.ok(!JSON.stringify(q.state).includes("viewer A")); // state contains the general word “Viewer”, never the samples
  assert.ok(!JSON.stringify(q).includes("PRIVATE_USER"));
  assert.ok(!JSON.stringify(q.questions.m0_r0).includes("viewer B"));
  assert.equal(Object.keys(q.questions).length, 12);
  assert.equal(fits(q), true);
  assert.equal(
    fits(plan(presets, [{ content: "x".repeat(65000) }], ch)),
    false,
  );
});
test("noul and choice contract validation fails closed for missing, extra, invalid or untyped answers", () => {
  const rules = [presets[0]],
    m = [{ content: "x" }],
    request = plan(rules, m, ch);
  const good = {
    model: "jev-1.14.0",
    usage: { input_tokens: 12, output_tokens: 3 },
    answers: { m0_r0: { type: "noul", noul: 0.97 } },
  };
  assert.deepEqual(parseAnswers(good, request, rules, m), [[0.97]]);
  for (const answers of [
    {},
    { ...good.answers, bonus: {} },
    { m0_r0: { type: "noul", noul: 1.2 } },
    { m0_r0: { type: "choice", noul: 0.97 } },
  ])
    assert.throws(() => parseAnswers({ ...good, answers }, request, rules, m));
  const choice = plan(rules, m, ch, "choice");
  assert.deepEqual(
    parseAnswers(
      {
        ...good,
        answers: {
          m0_r0: {
            type: "choice",
            choice: "yes",
            probabilities: { yes: 0.9, no: 0.1 },
          },
        },
      },
      choice,
      rules,
      m,
    ),
    [[0.9]],
  );
});
test("priority, ties, explicit exceptions, uncertainty, and expired policies", async () => {
  const rules = [
    { ...presets[0], priority: 42 },
    { ...presets[5], priority: 42 },
  ];
  assert.equal(resolve(rules, [0.98, 0.99]).action, "allow");
  assert.equal(resolve([presets[0]], [0.78]).action, "review");
  assert.equal(resolve([presets[0]], [0.41]).action, "review");
  assert.equal(activeRules([{ ...presets[0], expires: now() - 1 }]).length, 0);
  const m = [{ content: "Compartir el canal oficial: pásense por mi canal" }];
  const out = await mockProvider.evaluate({
    request: plan(rules, m, ch),
    rules,
    messages: m,
  });
  assert.equal(resolve(rules, out.scores[0]).action, "allow");
  assert.notEqual(
    localCacheKey(ch, m[0], "test"),
    localCacheKey({ ...ch, version: 2 }, m[0], "test"),
  );
});
test("unrelated permissions do not flag safe messages, while uncertain violations still go to review", () => {
  const rules = [
    presets.find((rule) => rule.id === "game"),
    presets.find((rule) => rule.id === "personal"),
  ];
  assert.equal(resolve(rules, [0.42, 0.02]).action, "allow");
  assert.equal(resolve(rules, [0.62, 0.02]).action, "allow");
  assert.equal(resolve(rules, [0.62, 0.55]).action, "review");
  assert.equal(resolve(rules, [0.09, 0.81]).action, "review");
});
test("raw RSA signatures, replay horizon, subscription ownership and duplicate identifiers", async () => {
  await live();
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const event = {
    message_id: "message",
    replies_to: {
      message_id: "earlier",
      content: "¿Cuál fue la jugada?",
      sender: { user_id: 52, is_anonymous: false },
    },
    content: "hola",
    created_at: new Date().toISOString(),
    broadcaster: { user_id: 71 },
    sender: {
      user_id: 84,
      identity: {
        badges: [
          null,
          { type: "subscriber", text: "Subscriber", count: 3, icon: "ignored" },
          { type: "subscriber", text: "Duplicate" },
          { type: "moderator", text: "Moderator" },
          { type: "invalid type", text: "Invalid" },
        ],
      },
    },
  };
  const raw = Buffer.from(JSON.stringify(event)),
    headers = {
      "kick-event-message-id": "delivery",
      "kick-event-message-timestamp": event.created_at,
      "kick-event-type": "chat.message.sent",
      "kick-event-version": "1",
      "kick-event-subscription-id": "sub",
    };
  const signed = () =>
    sign(
      "RSA-SHA256",
      Buffer.concat([
        Buffer.from(
          headers["kick-event-message-id"] +
            "." +
            headers["kick-event-message-timestamp"] +
            ".",
        ),
        raw,
      ]),
      privateKey,
    ).toString("base64");
  headers["kick-event-signature"] = signed();
  assert.throws(() =>
    authenticateWebhook(
      headers,
      Buffer.concat([raw, Buffer.from(" ")]),
      publicKey,
    ),
  );
  assert.throws(() =>
    authenticateWebhook(headers, raw, publicKey, now() + 301000),
  );
  await webhook(
    db,
    { ...headers, "kick-event-subscription-id": "other" },
    raw,
    publicKey,
  );
  assert.equal(Number((await one(db, "SELECT count(*) n FROM job")).n), 0);
  await webhook(db, headers, raw, publicKey);
  await webhook(db, headers, raw, publicKey);
  assert.equal(
    (await one(db, "SELECT reply FROM job WHERE id=$1", ["message"])).reply,
    event.replies_to.content,
  );
  headers["kick-event-message-id"] = "second";
  headers["kick-event-signature"] = signed();
  await webhook(db, headers, raw, publicKey);
  assert.equal(Number((await one(db, "SELECT count(*) n FROM job")).n), 1);
  const stored = await one(db, "SELECT badges,exempt FROM job");
  assert.equal(stored.exempt, true);
  assert.deepEqual(stored.badges, [
    { type: "subscriber", text: "Subscriber", count: 3 },
    { type: "moderator", text: "Moderator" },
  ]);
  await processOne(db, { provider });
  assert.deepEqual((await snapshot(db, "a")).recent[0].badges, stored.badges);
});
test("signed lifecycle events open chat ingestion only for a current stream", async () => {
  await live();
  await db.query(
    "UPDATE channel SET stream_started=NULL,stream_subscription='stream-sub' WHERE id='a'",
  );
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const startedAt = new Date(now() - 1000).toISOString();
  const endedAt = new Date(now() - 500).toISOString();
  let counter = 0;
  async function deliver(type, subscription, payload) {
    const id = "lifecycle-" + ++counter;
    const stamp = new Date().toISOString();
    const body = Buffer.from(
      JSON.stringify({ broadcaster: { user_id: 71 }, ...payload }),
    );
    const headers = {
      "kick-event-message-id": id,
      "kick-event-message-timestamp": stamp,
      "kick-event-type": type,
      "kick-event-version": "1",
      "kick-event-subscription-id": subscription,
      "kick-event-signature": sign(
        "RSA-SHA256",
        Buffer.concat([Buffer.from(`${id}.${stamp}.`), body]),
        privateKey,
      ).toString("base64"),
    };
    await webhook(db, headers, body, publicKey);
  }
  const status = (on, sub = "stream-sub") =>
    deliver("livestream.status.updated", sub, {
      is_live: on,
      started_at: startedAt,
      ended_at: on ? null : endedAt,
    });
  const chat = (id) =>
    deliver("chat.message.sent", "sub", {
      message_id: id,
      sender: { user_id: 84, identity: { badges: [] } },
      content: "hola",
      created_at: new Date().toISOString(),
    });
  await status(true, "incorrect-sub");
  await chat("offline");
  assert.equal(Number((await one(db, "SELECT count(*) n FROM job")).n), 0);
  const previousSession = (await getCh()).session;
  await status(true);
  assert.notEqual((await getCh()).session, previousSession);
  await chat("online");
  assert.equal(
    (await one(db, "SELECT state FROM job WHERE id='online'")).state,
    "queued",
  );
  await status(false);
  await status(true);
  await chat("after-offline");
  assert.equal((await getCh()).stream_started, null);
  assert.equal(Number((await one(db, "SELECT count(*) n FROM job")).n), 1);
  assert.equal(
    (await one(db, "SELECT state FROM job WHERE id='online'")).state,
    "expired",
  );
  let evaluated = 0;
  assert.equal(
    await processOne(db, {
      provider: {
        ...provider,
        evaluate: async () => {
          evaluated++;
        },
      },
    }),
    false,
  );
  assert.equal(evaluated, 0);
});
test("lease recovery, policy invalidation in flight and expired deliveries", async () => {
  const m = await add("Pásense por mi canal");
  assert.ok((await claim(db)).lease);
  await db.query("UPDATE job SET available=0 WHERE id=$1", [m.id]);
  await processOne(db, { provider });
  assert.equal((await decision(m.id)).status, "simulated");
  const next = await add("Pásense por mi canal");
  await processOne(db, {
    provider: {
      ...provider,
      evaluate: async (args) => {
        await db.query("UPDATE channel SET version=version+1 WHERE id='a'");
        return provider.evaluate(args);
      },
    },
  });
  assert.equal(await decision(next.id), undefined);
  assert.equal(
    (await one(db, "SELECT state FROM job WHERE id=$1", [next.id])).state,
    "expired",
  );
  ch = await getCh();
  const old = await add("old", "simulation", "84", { created: now() - 90000 });
  await processOne(db);
  assert.equal(await decision(old.id), undefined);
});
test("round robin gives a second tenant service and keeps policies isolated", async () => {
  const b = await one(db, "SELECT * FROM channel WHERE id='b'");
  await db.query("DELETE FROM policy WHERE channel='b'");
  await db.tx((tx) =>
    enqueue(
      tx,
      ch,
      Array.from({ length: 30 }, (_, i) => synthetic(ch, i)),
    ),
  );
  const other = { ...synthetic(b, 2), content: "Pásense por mi canal" };
  await db.tx((tx) => enqueue(tx, b, [other]));
  await processOne(db, { provider });
  await processOne(db, { provider });
  assert.equal(
    (
      await one(db, "SELECT action FROM decision WHERE channel=$1 AND id=$2", [
        "b",
        other.id,
      ])
    ).action,
    "allow",
  );
});
test("shared rate reservations enforce concurrent, request, token, tenant and budget limits", async () => {
  const c = { ...ch, settings: { ...settings(ch), rps: 1 } };
  const take = (o, n) => db.tx((tx) => reserve(tx, "jev", o, n));
  assert.ok(await take(c, 100));
  assert.equal(await take(c, 100), null);
  assert.equal(await take({ ...c, id: "b" }, 200000), null);
  await db.query("DELETE FROM reservation");
  process.env.JEV_CONCURRENCY = "1";
  try {
    const v = await Promise.all([take(c, 50), take({ ...c, id: "b" }, 50)]);
    assert.equal(v.filter(Boolean).length, 1);
  } finally {
    delete process.env.JEV_CONCURRENCY;
  }
  await db.query("DELETE FROM reservation");
  assert.equal(
    await take({ ...c, settings: { ...c.settings, budget: 0.001 } }, 50000),
    null,
  );
  process.env.JEV_RPS = "1";
  try {
    assert.ok(await take(c, 30));
    assert.equal(await take({ ...c, id: "b" }, 30), null);
  } finally {
    delete process.env.JEV_RPS;
  }
});
test("provider outages and 429 honor cooldown and never create a sanction", async () => {
  const m = await add("Pásense por mi canal");
  await processOne(db, {
    provider: {
      name: "jev",
      evaluate: async () => {
        throw Object.assign(Error("limit"), {
          providerStatus: 429,
          delay: 2000,
        });
      },
    },
  });
  assert.equal(await decision(m.id), undefined);
  assert.ok(
    (await one(db, "SELECT cooldown FROM scheduler WHERE id='jev'")).cooldown >
      now(),
  );
  assert.ok(retryDelay("2") >= 2000);
  await db.query("UPDATE job SET available=0");
  await processOne(db, {
    provider: {
      name: "broken",
      evaluate: async () => ({ model: "x", tokens: 0, scores: [[]] }),
    },
  });
  assert.equal(await decision(m.id), undefined);
  assert.equal(
    (await one(db, "SELECT state FROM job WHERE id=$1", [m.id])).state,
    "error",
  );
});
test("autonomous live moderation, human ban approval and owner exemptions", async () => {
  await live();
  const deletion = await add("Pásense por mi canal", "live");
  await processOne(db, { provider });
  assert.equal((await decision(deletion.id)).status, "pending");
  let sent = 0;
  const send = async () => {
    sent++;
  };
  await dispatch(db, send);
  await dispatch(db, send);
  assert.equal(sent, 1);
  const ban = await add("Les paso su dirección", "live");
  const owner = await add("Pásense por mi canal", "live", "71", {
    exempt: true,
  });
  await processOne(db, { provider });
  assert.equal((await decision(ban.id)).status, "review");
  assert.equal((await decision(owner.id)).status, "exempt");
  await dispatch(db, send);
  assert.equal(sent, 1);
});
test("action requests are channel bound, timeout minutes and unban body match Kick", () => {
  const j = { channel: "a", source: "live", subject: "84", id: "msg" },
    d = { channel: "a", id: "msg", action: "timeout", minutes: 3 },
    channel = { ...ch, broadcaster: 71 };
  assert.deepEqual(JSON.parse(actionRequest(channel, j, d)[1].body), {
    broadcaster_user_id: 71,
    user_id: 84,
    duration: 3,
  });
  assert.equal(actionRequest(channel, j, d, true)[1].method, "DELETE");
  assert.ok(
    !(
      "duration" in
      JSON.parse(actionRequest(channel, j, { ...d, action: "ban" })[1].body)
    ),
  );
  assert.throws(() => actionRequest(channel, { ...j, channel: "b" }, d));
  assert.throws(() => actionRequest(channel, { ...j, subject: "71" }, d));
});
test("lost dispatch response stays uncertain and suppresses repeat user sanctions", async () => {
  await live();
  const a = await add("Eres un inútil", "live");
  await processOne(db, { provider });
  let sent = 0;
  await dispatch(db, async () => {
    sent++;
    throw Error("connection lost");
  });
  assert.equal((await decision(a.id)).status, "uncertain");
  const b = await add("Eres un inútil", "live");
  await processOne(db, { provider });
  await dispatch(db, async () => {
    sent++;
  });
  assert.equal((await decision(b.id)).status, "suppressed");
  assert.equal(sent, 1);
  await db.query(
    "UPDATE decision SET status='sending',dispatched=0 WHERE id=$1",
    [a.id],
  );
  await maintain(db);
  assert.equal((await decision(a.id)).status, "uncertain");
});
test("kill switch, mass-action breaker and authorization withdrawal stop dispatch", async () => {
  await live();
  process.env.SANCTIONS_PER_MINUTE = "1";
  const a = await add("Pásense por mi canal", "live"),
    b = await add("Pásense por mi canal", "live");
  await processOne(db, { provider });
  let sent = 0;
  for (let i = 0; i < 2; i++)
    await dispatch(db, async () => {
      sent++;
    });
  assert.equal(sent, 1);
  assert.equal((await getCh()).stopped, true);
  assert.ok(
    [await decision(a.id), await decision(b.id)].some(
      (x) => x.status === "stopped",
    ),
  );
  const m = await add("Pásense por mi canal", "live");
  let called = false;
  process.env.GATEWAY_TRANSFER_APPROVALS = "{}";
  await processOne(db, {
    provider: {
      name: "jev",
      evaluate: () => {
        called = true;
      },
    },
  });
  assert.equal(called, false);
  assert.equal(await decision(m.id), undefined);
});
test("AES-GCM, PKCE, one-use OAuth state and encrypted refresh rotation", async () => {
  const encrypted = seal(grant());
  assert.ok(!encrypted.includes("synthetic"));
  assert.deepEqual(unseal(encrypted).access_token, "synthetic-access");
  assert.throws(() => unseal(encrypted.slice(0, -4) + "AAAA"));
  const url = new URL(await connect(db, ch, "session", false));
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("scope"), "channel:read events:subscribe");
  const session = { hash: "session", memberships: { a: "owner" } },
    state = url.searchParams.get("state");
  await assert.rejects(
    callback(db, { ...session, hash: "other" }, state, "code"),
  );
  let hits = 0;
  globalThis.fetch = async (url, opts) => {
    hits++;
    return Response.json(
      String(url).endsWith("/channels")
        ? { data: [{ broadcaster_user_id: 71, slug: "fixture" }] }
        : {
            access_token: "new",
            refresh_token: "rotated",
            scope: "channel:read events:subscribe",
            expires_in: 3600,
          },
    );
  };
  await callback(db, session, state, "code");
  await assert.rejects(callback(db, session, state, "code"));
  assert.equal(hits, 2);
  await db.query("UPDATE channel SET vault=$1 WHERE id='a'", [
    seal({
      ...grant(),
      scope: "channel:read events:subscribe",
      expiry: now() - 5000,
    }),
  ]);
  ch = await getCh();
  await db.tx((tx) => access(tx, ch));
  assert.equal(unseal((await getCh()).vault).refresh_token, "rotated");
  assert.equal(hits, 3);
});
test("Kick connection uses separate consent, reports callback outcomes and keeps a newer grant", async () => {
  const { hash } = await import("../server/config.mjs");
  const ownerKey = "a".repeat(43);
  const moderatorKey = "b".repeat(43);
  process.env.OPERATORS = JSON.stringify([
    { name: "owner", keyHash: "a".repeat(64), channels: { a: "owner" } },
    {
      name: "moderator",
      keyHash: "b".repeat(64),
      channels: { a: "moderator" },
    },
  ]);
  for (const [key, name, role] of [
    [ownerKey, "owner", "owner"],
    [moderatorKey, "moderator", "moderator"],
  ])
    await db.query("INSERT INTO login_session VALUES($1,$2,$3::jsonb,$4)", [
      hash(key),
      name,
      JSON.stringify({ a: role }),
      now() + 60000,
    ]);
  const server = application(db).listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const call = (path, body, key = ownerKey) =>
    originalFetch(base + path, {
      redirect: "manual",
      method: body ? "POST" : "GET",
      headers: {
        cookie: "gato_session=" + key,
        origin: process.env.APP_ORIGIN,
        "x-gato-request": "1",
        "content-type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  async function start(actions) {
    const response = await call("/api/ch/a/connect", { actions });
    assert.equal(response.status, 200);
    return new URL((await response.json()).url).searchParams;
  }
  async function finish(state, query, key) {
    const response = await call(
      "/api/kick/callback?" + new URLSearchParams({ state, ...query }),
      undefined,
      key,
    );
    assert.equal(response.status, 303);
    const location = new URL(response.headers.get("location"), base);
    assert.equal(location.pathname, "/configuracion/");
    return location.searchParams;
  }
  const minimal = "channel:read events:subscribe";
  const full = minimal + " moderation:chat_message:manage moderation:ban";
  let tokenExchanges = 0;
  let identity = 71;
  globalThis.fetch = async (url, options) => {
    if (String(url).endsWith("/channels"))
      return Response.json({
        data: [{ broadcaster_user_id: identity, slug: "fixture" }],
      });
    assert.ok(String(url).endsWith("/oauth/token"));
    tokenExchanges++;
    return Response.json({
      access_token: "access",
      refresh_token: "refresh",
      scope: options.body.get("code") === "full" ? full : minimal,
      expires_in: 3600,
    });
  };
  try {
    assert.equal(
      (await call("/api/ch/a/connect", { actions: false }, moderatorKey))
        .status,
      403,
    );
    const canceled = (await start(false)).get("state");
    const failed = await finish(canceled, { error: "access_denied" });
    assert.equal(failed.get("kick"), "kick_consent_denied");
    assert.equal(failed.get("channel"), "a");
    assert.equal(
      (await finish(canceled, { code: "minimal" })).get("kick"),
      "oauth_state",
    );
    assert.equal(tokenExchanges, 0);

    const read = await start(false);
    assert.equal(read.get("scope"), minimal);
    assert.equal(
      (await finish(read.get("state"), { code: "minimal" }, moderatorKey)).get(
        "kick",
      ),
      "oauth_state",
    );
    assert.equal(
      (await finish(read.get("state"), { code: "minimal" })).get("kick"),
      "connected",
    );
    assert.equal((await snapshot(db, "a")).channel.kickModeration, false);

    const stale = await start(false);
    const upgrade = await start(true);
    assert.equal(upgrade.get("scope"), full);
    assert.equal(
      (await finish(upgrade.get("state"), { code: "full" })).get("kick"),
      "connected",
    );
    assert.equal((await snapshot(db, "a")).channel.kickModeration, true);
    assert.equal(
      (await finish(stale.get("state"), { code: "minimal" })).get("kick"),
      "oauth_state",
    );
    assert.equal(tokenExchanges, 2);
    const wrong = await start(false);
    assert.equal(wrong.get("scope"), full);
    identity = 87;
    assert.equal(
      (await finish(wrong.get("state"), { code: "full" })).get("kick"),
      "channel_identity",
    );
    assert.equal(Number((await getCh()).broadcaster), 71);
    assert.equal((await snapshot(db, "a")).channel.kickModeration, true);
  } finally {
    await new Promise((done) => server.close(done));
    delete process.env.OPERATORS;
  }
});
test("session authorization, CSRF, privacy removal and opt-out enforcement", async () => {
  process.env.OPERATORS = JSON.stringify([
    { name: "op", keyHash: "a".repeat(64), channels: { a: "owner" } },
    { name: "read", keyHash: "b".repeat(64), channels: { a: "viewer" } },
  ]);
  const { hash } = await import("../server/config.mjs"),
    key = "a".repeat(43),
    readKey = "b".repeat(43);
  for (const [k, actor, role] of [
    [key, "op", "owner"],
    [readKey, "read", "viewer"],
  ])
    await db.query("INSERT INTO login_session VALUES($1,$2,$3::jsonb,$4)", [
      hash(k),
      actor,
      JSON.stringify({ a: role }),
      now() + 60000,
    ]);
  const server = application(db).listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const call = (path, body, extra = {}, k = key) =>
    originalFetch(base + path, {
      method: body ? "POST" : "GET",
      headers: {
        cookie: "gato_session=" + k,
        origin: process.env.APP_ORIGIN,
        "x-gato-request": "1",
        "content-type": "application/json",
        ...extra,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  try {
    assert.equal((await call("/api/ch/b/state")).status, 403);
    assert.equal(
      (await call("/api/session", undefined, { cookie: "vigia=" + key }))
        .status,
      200,
    );
    assert.equal(
      (
        await call(
          "/api/ch/a/stop",
          { stopped: true },
          { origin: "https://other.invalid" },
        )
      ).status,
      403,
    );
    assert.equal(
      (await call("/api/ch/a/stop", { stopped: true }, {}, readKey)).status,
      403,
    );
    await add("hola", "live", "84");
    assert.equal(
      (await call("/api/ch/a/privacy", { subject: "84", optout: true })).status,
      200,
    );
    await add("hola otra vez", "live", "84");
    assert.equal(Number((await one(db, "SELECT count(*) n FROM job")).n), 0);
  } finally {
    delete process.env.OPERATORS;
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
});

function fakeVercelOidcToken(exp = Math.floor(Date.now() / 1000) + 600) {
  return [
    "header",
    Buffer.from(
      JSON.stringify({ iss: "https://oidc.vercel.com/test", exp }),
    ).toString("base64url"),
    "signature",
  ].join(".");
}

test("expired OIDC fails closed and never falls back to a Gateway API key", async () => {
  const { jevProvider } = await import("../server/inference.mjs");
  process.env.VERCEL_OIDC_TOKEN = fakeVercelOidcToken(1);
  process.env.AI_GATEWAY_API_KEY = "unapproved-fallback";
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw Error("unexpected network access");
  };
  try {
    await assert.rejects(jevProvider.evaluate({}), {
      code: "gateway_oidc_expired",
    });
    assert.equal(calls, 0);
  } finally {
    delete process.env.VERCEL_OIDC_TOKEN;
    delete process.env.AI_GATEWAY_API_KEY;
  }
});

test("duplicate Kick credentials cannot enter the OAuth authorization URL", async () => {
  const { connect } = await import("../server/kick.mjs");
  const previous = process.env.KICK_CLIENT_SECRET;
  process.env.KICK_CLIENT_SECRET = process.env.KICK_CLIENT_ID;
  try {
    await assert.rejects(connect(db, { id: "a" }, "test", false), {
      code: "kick_not_configured",
    });
  } finally {
    process.env.KICK_CLIENT_SECRET = previous;
  }
});
test("real Jev adapter uses named questions, bills reported tokens once and never exports account fields", async () => {
  await live();
  const testToken = fakeVercelOidcToken();
  process.env.VERCEL_OIDC_TOKEN = testToken;
  let calls = 0;
  globalThis.fetch = async (url, opts) => {
    calls++;
    assert.equal(url, "https://ai-gateway.vercel.sh/typesafe/v1/systemone");
    assert.equal(opts.headers.authorization, "Bearer " + testToken);
    assert.equal(opts.redirect, "error");
    const req = JSON.parse(opts.body);
    assert.ok(!opts.body.includes("PRIVATE_VIEWER"));
    assert.ok(!opts.body.includes("PRIVATE_BADGE"));
    assert.equal(req.model, "typesafe-ai/jev-1.14.0");
    const answers = Object.fromEntries(
      Object.entries(req.questions).map(([k, v]) => [
        k,
        {
          type: "noul",
          noul: v.instructions.rule_id === "promo" ? 0.99 : 0.01,
        },
      ]),
    );
    return Response.json({
      model: req.model,
      usage: { input_tokens: 420, output_tokens: 9 },
      answers,
    });
  };
  try {
    const m = await add("Pásense por mi canal", "live", "84", {
      author: "PRIVATE_VIEWER",
      badges: [{ type: "subscriber", text: "PRIVATE_BADGE" }],
    });
    await processOne(db);
    assert.equal(calls, 1);
    const d = await decision(m.id);
    assert.equal(d.status, "pending");
    assert.equal(d.model, "jev-1.14.0");
    assert.equal(d.cost, (420 * 0.042) / 1e6);
    const usage = await one(db, "SELECT * FROM usage");
    assert.equal(usage.tokens, 420);
    assert.equal(usage.cost, d.cost);
  } finally {
    delete process.env.VERCEL_OIDC_TOKEN;
  }
});
test("separate workers claim one outbox action and honor a 429 before retry and manual reversal", async () => {
  await live();
  const m = await add("Eres un inútil", "live");
  await processOne(db, { provider });
  let calls = 0;
  const send = async () => {
    calls++;
    if (calls === 1)
      throw Object.assign(Error("limited"), {
        providerStatus: 429,
        delay: 1500,
      });
  };
  await dispatch(db, send);
  assert.equal((await decision(m.id)).status, "pending");
  await dispatch(db, send);
  assert.equal(calls, 1);
  await db.query("UPDATE scheduler SET cooldown=0 WHERE id='kick'");
  await db.query("UPDATE decision SET retry_at=0");
  await Promise.all([
    dispatch(db, send),
    dispatch(db, send),
    dispatch(db, send),
  ]);
  assert.equal(calls, 2);
  assert.equal((await decision(m.id)).status, "success");
  await db.tx((tx) => review(tx, ch, m.id, "reverse"));
  await dispatch(db, async (_c, _j, _d, _tok, reverse) => {
    assert.equal(reverse, true);
  });
  assert.equal((await decision(m.id)).status, "reversed");
});
test("subscription reconciliation, revocation, plaintext OK and privacy cleanup match documented transports", async () => {
  const { checkSubscription, validateGrant, disconnect } =
    await import("../server/kick.mjs");
  await live();
  const subscriptions = new Map();
  const reqs = [];
  globalThis.fetch = async (url, options) => {
    reqs.push([String(url), options.method]);
    if (String(url).includes("/subscriptions")) {
      if (options.method === "POST") {
        const { events } = JSON.parse(options.body);
        const data = events.map(({ name, version }) => {
          const id = "synthetic-" + name;
          subscriptions.set(id, {
            event: name,
            version,
            id,
            broadcaster_user_id: 71,
            method: "webhook",
          });
          return { name, version, subscription_id: id };
        });
        return Response.json({ data });
      }
      if (options.method === "DELETE") {
        subscriptions.delete(new URL(url).searchParams.get("id"));
        return new Response(null, { status: 204 });
      }
      return Response.json({ data: [...subscriptions.values()] });
    }
    if (String(url).includes("/revoke?")) return new Response("OK");
    throw Error("unexpected call");
  };
  await db.query(
    "UPDATE channel SET stream_started=NULL,subscription=NULL WHERE id='a'",
  );
  await checkSubscription(db, "a");
  assert.equal(subscriptions.size, 1);
  assert.ok(subscriptions.has("synthetic-livestream.status.updated"));
  await db.query(
    "UPDATE channel SET stream_started=$1,stream_checked=$1 WHERE id='a'",
    [now()],
  );
  await checkSubscription(db, "a");
  await checkSubscription(db, "a");
  assert.equal(reqs.filter(([, method]) => method === "POST").length, 2);
  assert.equal((await getCh()).subscription, "synthetic-chat.message.sent");
  await db.query("UPDATE channel SET stream_started=NULL WHERE id='a'");
  await checkSubscription(db, "a");
  assert.equal(subscriptions.size, 1);
  assert.equal((await getCh()).subscription, null);
  await add("hola", "live");
  await disconnect(db, "a");
  assert.equal((await getCh()).vault, null);
  assert.equal(reqs.filter((x) => x[0].includes("/revoke?")).length, 2);
  await live();
  await add("hola", "live");
  globalThis.fetch = async () => Response.json({ data: { active: false } });
  assert.equal(await validateGrant(db, "a"), false);
  assert.equal((await getCh()).mode, "simulation");
  assert.equal(
    Number((await one(db, "SELECT count(*) n FROM job WHERE source='live'")).n),
    0,
  );
});
test("retention clears content, parent context and visible author without keeping a raw archive", async () => {
  const m = await add("demo", "simulation", "84", {
    created: now() - 3600000,
    received: now() - 3600000,
    reply: "context",
    badges: [{ type: "moderator", text: "Moderator" }],
  });
  await maintain(db);
  const j = await one(db, "SELECT * FROM job WHERE id=$1", [m.id]);
  assert.equal(j.content, null);
  assert.equal(j.reply, null);
  assert.equal(j.author, null);
  assert.equal(j.badges, null);
});
test("a disk queue survives a database close and reopen", async () => {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "el-gato-de-la-w-recovery-"));
  let disk = await database("", dir);
  try {
    await createChannel(disk, "restart", "Restart");
    const c = await one(disk, "SELECT * FROM channel"),
      m = synthetic(c, 1);
    await disk.tx((tx) => enqueue(tx, c, [m]));
    await claim(disk);
    await disk.close();
    disk = await database("", dir);
    await disk.query("UPDATE job SET available=0 WHERE state='leased'");
    await processOne(disk, { provider });
    assert.equal(
      (await one(disk, "SELECT count(*) AS n FROM decision")).n.toString(),
      "1",
    );
  } finally {
    await disk.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("admission caps preserve idempotent replay even under full backlog", async () => {
  process.env.CHANNEL_QUEUE_CAP = "10";
  try {
    const input = Array.from({ length: 10 }, (_, i) => synthetic(ch, i));
    assert.equal(await db.tx((tx) => enqueue(tx, ch, input)), 10);
    assert.equal(await db.tx((tx) => enqueue(tx, ch, [input[0]])), 0);
    await assert.rejects(
      db.tx((tx) => enqueue(tx, ch, [synthetic(ch, 20)])),
      (e) => e.code === "queue_full",
    );
  } finally {
    delete process.env.CHANNEL_QUEUE_CAP;
  }
});
test("uncertain execution needs an operator outcome before it can be reversed", async () => {
  await live();
  const m = await add("Eres un inútil", "live");
  await processOne(db, { provider });
  await dispatch(db, async () => {
    throw Error("unknown");
  });
  await assert.rejects(db.tx((tx) => review(tx, ch, m.id, "reverse")));
  await db.tx((tx) => review(tx, ch, m.id, "confirmed"));
  assert.equal((await decision(m.id)).status, "success");
  await db.tx((tx) => review(tx, ch, m.id, "reverse"));
  await dispatch(db, async () => {
    throw Error("unknown reversal");
  });
  assert.equal((await decision(m.id)).status, "uncertain");
  await db.tx((tx) => review(tx, ch, m.id, "absent"));
  assert.equal((await decision(m.id)).status, "success");
});

test("receipt-only webhook records broadcaster messages and reaches the cap without queueing inference", async () => {
  const { startKickReceiptTest, stopKickReceiptTest } =
    await import("../server/kick.mjs");
  const { receiptSnapshot } = await import("../server/receipt.mjs");
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const originalLive = process.env.ENABLE_LIVE;
  process.env.ENABLE_LIVE = "false";
  process.env.KICK_RECEIPT_TEST = "true";
  let created = 0;
  let removed = 0;
  try {
    const now = new Date().toISOString();
    const key = seal({
      access_token: "fixture",
      refresh_token: "fixture",
      scope: "channel:read events:subscribe",
      expiry: Date.now() + 120000,
    });
    await db.query(
      "UPDATE channel SET broadcaster=501,vault=$1,grant_checked=$2 WHERE id='a'",
      [key, Date.now()],
    );
    globalThis.fetch = async (target, options) => {
      const url = new URL(target);
      assert.equal(
        url.origin + url.pathname,
        "https://api.kick.com/public/v1/events/subscriptions",
      );
      if (options?.method === "POST") {
        created++;
        return Response.json({
          data: [
            {
              name: "chat.message.sent",
              version: 1,
              subscription_id: "receipt-sub",
            },
          ],
        });
      }
      if (options?.method === "DELETE") {
        removed++;
        assert.equal(url.searchParams.get("id"), "receipt-sub");
        return new Response(null, { status: 204 });
      }
      return Response.json({ data: [] });
    };
    await startKickReceiptTest(db, "a");
    assert.equal(created, 1);

    async function send(id, sender, wrong = false) {
      const event = "delivery-" + id;
      const body = Buffer.from(
        JSON.stringify({
          message_id: id,
          created_at: now,
          content: "Nota de la prueba",
          broadcaster: { user_id: 501 },
          sender: {
            user_id: sender,
            identity: {
              badges: [{ type: "broadcaster", text: "Broadcaster" }],
            },
          },
        }),
      );
      const signature = sign(
        "RSA-SHA256",
        Buffer.concat([Buffer.from(event + "." + now + "."), body]),
        privateKey,
      ).toString("base64");
      await webhook(
        db,
        {
          "kick-event-message-id": event,
          "kick-event-message-timestamp": now,
          "kick-event-signature": signature,
          "kick-event-type": "chat.message.sent",
          "kick-event-version": "1",
          "kick-event-subscription-id": wrong ? "invalid" : "receipt-sub",
        },
        body,
        publicKey,
      );
    }
    await send("wrong-sender", 502);
    await send("wrong-sub", 501, true);
    await send("own-1", 501);
    await send("own-1", 501);
    for (let i = 2; i <= 6; i++) await send("own-" + i, 501);
    const current = await one(db, "SELECT * FROM channel WHERE id='a'");
    const state = await receiptSnapshot(db, current);
    assert.equal(state.messages.length, 5);
    assert.deepEqual(state.messages[0].badges, [
      { type: "broadcaster", text: "Broadcaster" },
    ]);
    assert.deepEqual(state.messages.map(({ id }) => id).sort(), [
      "own-1",
      "own-2",
      "own-3",
      "own-4",
      "own-5",
    ]);
    assert.equal(state.active, false);
    assert.equal(state.cleanupPending, true);
    assert.equal(Number((await one(db, "SELECT count(*) AS n FROM job")).n), 0);
    assert.equal(
      Number((await one(db, "SELECT count(*) AS n FROM usage")).n),
      0,
    );
    await stopKickReceiptTest(db, "a");
    assert.equal(removed, 1);
    assert.equal(
      (await one(db, "SELECT subscription FROM channel WHERE id='a'"))
        .subscription,
      null,
    );
  } finally {
    delete process.env.KICK_RECEIPT_TEST;
    process.env.ENABLE_LIVE = originalLive;
  }
});
