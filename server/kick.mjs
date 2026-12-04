import { chatBadges } from "./chat-badges.mjs";
import { recordStream, recordStreamEvent } from "./livestream.mjs";
import {
  captureReceipt,
  receiptEnabled,
  receiptWindow,
  receiving,
} from "./receipt.mjs";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  verify,
} from "node:crypto";
import { one } from "./db.mjs";
import {
  approved,
  grantCurrent,
  httpError,
  now,
  uid,
  liveProcessing,
} from "./config.mjs";
import { retryDelay } from "./inference.mjs";
import { enqueue } from "./queue.mjs";

const api = "https://api.kick.com/public/v1",
  oauth = "https://id.kick.com/oauth";
const connectionScopes = ["channel:read", "events:subscribe"];
const moderationScopes = ["moderation:chat_message:manage", "moderation:ban"];
const key = () => {
  const k = Buffer.from(process.env.CREDENTIAL_KEY || "", "base64");
  if (k.length !== 32) throw httpError(503, "credential_key_missing");
  return k;
};
export function seal(data) {
  const iv = randomBytes(12),
    c = createCipheriv("aes-256-gcm", key(), iv);
  const bytes = Buffer.concat([
    c.update(JSON.stringify(data), "utf8"),
    c.final(),
  ]);
  return [iv, c.getAuthTag(), bytes]
    .map((b) => b.toString("base64url"))
    .join(".");
}
export function unseal(v) {
  const [iv, tag, bytes] = v.split(".").map((s) => Buffer.from(s, "base64url"));
  const c = createDecipheriv("aes-256-gcm", key(), iv);
  c.setAuthTag(tag);
  return JSON.parse(Buffer.concat([c.update(bytes), c.final()]).toString());
}
async function call(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(6000),
    redirect: "error",
  });
  if (!response.ok)
    throw Object.assign(httpError(502, "kick_http_" + response.status), {
      providerStatus: response.status,
      delay: retryDelay(response.headers.get("retry-after")),
    });
  if (response.status === 204) return {};
  const text = await response.text();
  return !text || text.trim() === "OK" ? {} : JSON.parse(text);
}
const auth = (token) => ({
  authorization: "Bearer " + token,
  "content-type": "application/json",
});
const redirect = () =>
  new URL("/api/kick/callback", process.env.APP_ORIGIN).href;
const tokenRequest = (extra) =>
  call(oauth + "/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: process.env.KICK_CLIENT_ID,
      client_secret: process.env.KICK_CLIENT_SECRET,
      ...extra,
    }),
  });
function tokens(data, scopes, prior) {
  const granted = (data.scope || prior?.scope || "").split(/\s+/);
  if (
    !data.access_token ||
    !(data.refresh_token || prior?.refresh_token) ||
    !Number.isFinite(Number(data.expires_in)) ||
    Number(data.expires_in) <= 0 ||
    scopes.split(" ").some((s) => !granted.includes(s))
  )
    throw httpError(403, "kick_grant_incomplete");
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token || prior.refresh_token,
    expiry: now() + Number(data.expires_in) * 1000,
    scope: granted.join(" "),
  };
}
export function kickCredentialsConfigured() {
  const {
    KICK_CLIENT_ID: id,
    KICK_CLIENT_SECRET: secret,
    APP_ORIGIN: origin,
    CREDENTIAL_KEY: vaultKey,
  } = process.env;
  // A duplicated secret must never be placed into the authorization URL.
  return Boolean(
    id &&
    secret &&
    id !== secret &&
    origin &&
    Buffer.from(vaultKey || "", "base64").length === 32,
  );
}
export function hasKickModeration(ch) {
  if (!ch.vault) return false;
  try {
    const scopes = unseal(ch.vault).scope.split(/\s+/);
    return moderationScopes.every((scope) => scopes.includes(scope));
  } catch {
    return false;
  }
}
export async function connect(db, ch, sessionHash, actions) {
  if (!kickCredentialsConfigured()) throw httpError(503, "kick_not_configured");
  key();
  const state = randomBytes(32).toString("base64url"),
    verifier = randomBytes(48).toString("base64url");
  const scopes = [
    ...connectionScopes,
    ...(actions || hasKickModeration(ch) ? moderationScopes : []),
  ].join(" ");
  await db.query(
    `INSERT INTO oauth(state,session_hash,channel,verifier,scopes,expiry,kick_connection_version)
     VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [
      state,
      sessionHash,
      ch.id,
      seal(verifier),
      scopes,
      now() + 600000,
      ch.kick_connection_version,
    ],
  );
  const q = new URLSearchParams({
    client_id: process.env.KICK_CLIENT_ID,
    response_type: "code",
    redirect_uri: redirect(),
    state,
    scope: scopes,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  });
  return oauth + "/authorize?" + q;
}
export async function callback(db, session, state, code, providerError) {
  if (!/^[a-zA-Z0-9_-]{43}$/.test(state)) throw httpError(403, "oauth_state");
  const grant = await one(
    db,
    "DELETE FROM oauth WHERE state=$1 AND session_hash=$2 AND expiry>$3 RETURNING *",
    [state, session.hash, now()],
  );
  if (!grant || session.memberships[grant.channel] !== "owner")
    throw httpError(403, "oauth_state");
  try {
    if (providerError === "access_denied")
      throw httpError(400, "kick_consent_denied");
    if (
      providerError ||
      typeof code !== "string" ||
      !code ||
      code.length > 2048
    )
      throw httpError(400, "kick_authorization_failed");
    const current = await one(
      db,
      "SELECT broadcaster,kick_connection_version FROM channel WHERE id=$1",
      [grant.channel],
    );
    if (current?.kick_connection_version !== grant.kick_connection_version)
      throw httpError(409, "oauth_state");
    const t = tokens(
      await tokenRequest({
        grant_type: "authorization_code",
        code,
        code_verifier: unseal(grant.verifier),
        redirect_uri: redirect(),
      }),
      grant.scopes,
    );
    const result = await call(api + "/channels", {
        headers: auth(t.access_token),
      }),
      self = result.data?.[0];
    if (
      result.data?.length !== 1 ||
      !Number.isSafeInteger(self?.broadcaster_user_id) ||
      self.broadcaster_user_id <= 0 ||
      typeof self.slug !== "string" ||
      !self.slug
    )
      throw httpError(400, "channel_identity");
    if (
      current.broadcaster !== null &&
      Number(current.broadcaster) !== self.broadcaster_user_id
    )
      throw httpError(409, "channel_identity");
    const saved = await one(
      db,
      `UPDATE channel SET broadcaster=$2,vault=$3,name=$4,health='connected',grant_checked=$5,
       kick_connection_version=kick_connection_version+1
       WHERE id=$1 AND kick_connection_version=$6 AND (broadcaster IS NULL OR broadcaster=$2) RETURNING id`,
      [
        grant.channel,
        self.broadcaster_user_id,
        seal(t),
        self.slug,
        now(),
        grant.kick_connection_version,
      ],
    );
    if (!saved) throw httpError(409, "oauth_state");
    return saved.id;
  } catch (error) {
    const result =
      error.code === "23505" ? httpError(409, "kick_channel_conflict") : error;
    throw Object.assign(result, { channelId: grant.channel });
  }
}
export async function access(tx, ch) {
  if (!ch.vault) throw httpError(409, "kick_disconnected");
  const t = unseal(ch.vault);
  if (t.expiry > now() + 30000) return t;
  const updated = tokens(
    await tokenRequest({
      grant_type: "refresh_token",
      refresh_token: t.refresh_token,
    }),
    t.scope,
    t,
  );
  await tx.query("UPDATE channel SET vault=$2 WHERE id=$1", [
    ch.id,
    seal(updated),
  ]);
  return updated;
}
async function purgeGrant(tx, id) {
  await tx.query("DELETE FROM job WHERE channel=$1 AND source='live'", [id]);
  await tx.query("DELETE FROM usage WHERE channel=$1", [id]);
  await tx.query("DELETE FROM kick_receipt WHERE channel=$1", [id]);
  await tx.query("DELETE FROM reservation WHERE channel=$1", [id]);
  await tx.query("DELETE FROM optout WHERE channel=$1", [id]);
  await tx.query("DELETE FROM oauth WHERE channel=$1", [id]);
  await tx.query(
    "UPDATE channel SET subscription=NULL,stream_subscription=NULL,stream_started=NULL,stream_checked=NULL,stream_event_at=0,vault=NULL,broadcaster=NULL,health='offline',last_event=NULL,receipt_until=0,receipt_owns_subscription=false,name=id,mode='simulation',stopped=true,version=version+1,kick_connection_version=kick_connection_version+1,settings=settings-'trusted' WHERE id=$1",
    [id],
  );
}
// A revoked or narrowed grant must trigger local deletion even if the owner is offline.
export async function validateGrant(db, id) {
  return db.tx(async (tx) => {
    await one(
      tx,
      "SELECT channel FROM action_gate WHERE channel=$1 FOR UPDATE",
      [id],
    );
    const ch = await one(tx, "SELECT * FROM channel WHERE id=$1 FOR UPDATE", [
      id,
    ]);
    if (!ch?.vault) return false;
    const previous = unseal(ch.vault);
    try {
      const t = await access(tx, ch);
      const result = await call(oauth + "/token/introspect", {
        method: "POST",
        headers: auth(t.access_token),
      });
      const d = result.data;
      if (!d || typeof d.active !== "boolean")
        throw httpError(502, "invalid_introspection");
      if (
        !d.active ||
        d.client_id !== process.env.KICK_CLIENT_ID ||
        d.token_type !== "user" ||
        previous.scope.split(" ").some(
          (s) =>
            !String(d.scope || "")
              .split(" ")
              .includes(s),
        )
      ) {
        await purgeGrant(tx, id);
        return false;
      }
      await tx.query("UPDATE channel SET grant_checked=$2 WHERE id=$1", [
        id,
        now(),
      ]);
      return true;
    } catch (e) {
      if (
        [400, 401, 403].includes(e.providerStatus) ||
        e.code === "kick_grant_incomplete"
      ) {
        await purgeGrant(tx, id);
        return false;
      }
      throw e;
    }
  });
}
const chatEvent = "chat.message.sent";
const streamEvent = "livestream.status.updated";
async function removeSubscription(id, token) {
  try {
    await call(api + "/events/subscriptions?id=" + encodeURIComponent(id), {
      method: "DELETE",
      headers: auth(token),
    });
  } catch (error) {
    if (error.providerStatus !== 404) throw error;
  }
}

export async function reconcileLivestream(db, id) {
  const grant = await db.tx(async (tx) => {
    const ch = await one(tx, "SELECT * FROM channel WHERE id=$1 FOR UPDATE", [
      id,
    ]);
    if (!ch?.vault || !approved(id) || ch.mode !== "autonomous") return null;
    const token = await access(tx, ch);
    return { broadcaster: ch.broadcaster, token: token.access_token };
  });
  if (!grant) return;
  const checked = now();
  const result = await call(
    api + "/channels?broadcaster_user_id=" + grant.broadcaster,
    {
      headers: auth(grant.token),
    },
  );
  const stream = result.data?.find(
    (entry) => entry.broadcaster_user_id === Number(grant.broadcaster),
  )?.stream;
  if (typeof stream?.is_live !== "boolean")
    throw httpError(502, "invalid_stream_status");
  const started = stream.is_live ? Date.parse(stream.start_time) : null;
  if (
    started !== null &&
    (!Number.isFinite(started) || started <= 0 || started > checked + 60000)
  )
    throw httpError(502, "invalid_stream_status");
  await db.tx(async (tx) => {
    const ch = await one(tx, "SELECT * FROM channel WHERE id=$1 FOR UPDATE", [
      id,
    ]);
    if (
      ch?.vault &&
      ch.broadcaster === grant.broadcaster &&
      ch.mode === "autonomous" &&
      approved(id)
    )
      await recordStream(
        tx,
        ch,
        started,
        checked,
        Math.max(
          ch.stream_event_at,
          started ?? (ch.stream_started ? checked : 0),
        ),
      );
  });
}

export async function checkSubscription(db, id, create = true) {
  return db.tx(async (tx) => {
    const ch = await one(tx, "SELECT * FROM channel WHERE id=$1 FOR UPDATE", [
      id,
    ]);
    const receipt = receiving(ch);
    if (ch.receipt_until && !receipt) return;
    const armed = ch.mode === "autonomous" && approved(id);
    if (
      !ch.vault ||
      (!receipt && !armed && !ch.subscription && !ch.stream_subscription)
    )
      return;
    const { access_token: token } = await access(tx, ch);
    const base = api + "/events/subscriptions";
    const list = await call(base + "?broadcaster_user_id=" + ch.broadcaster, {
      headers: auth(token),
    });
    if (!Array.isArray(list.data)) throw httpError(502, "subscription_missing");
    const find = (event) =>
      list.data.find(
        (x) =>
          x.event === event &&
          x.version === 1 &&
          x.broadcaster_user_id === Number(ch.broadcaster) &&
          x.method === "webhook",
      )?.id;
    async function ensure(event) {
      const existing = find(event);
      if (existing) return existing;
      if (!create) throw httpError(502, "subscription_missing");
      const result = await call(base, {
        method: "POST",
        headers: auth(token),
        body: JSON.stringify({
          method: "webhook",
          events: [{ name: event, version: 1 }],
        }),
      });
      const subscription = result.data?.find(
        (x) => x.name === event && x.version === 1 && !x.error,
      )?.subscription_id;
      if (!subscription) throw httpError(502, "subscription_missing");
      return subscription;
    }
    const wantsChat = receipt || liveProcessing(ch);
    const streamSubscription = armed ? await ensure(streamEvent) : null;
    if (!armed && ch.stream_subscription)
      await removeSubscription(ch.stream_subscription, token);
    const chatSubscription = wantsChat ? await ensure(chatEvent) : null;
    if (!wantsChat && ch.subscription && !ch.receipt_until)
      await removeSubscription(ch.subscription, token);
    await tx.query(
      "UPDATE channel SET subscription=$2,stream_subscription=$3,health=$4,receipt_owns_subscription=receipt_owns_subscription OR $5 WHERE id=$1",
      [
        id,
        chatSubscription,
        streamSubscription,
        chatSubscription || streamSubscription ? "subscribed" : "connected",
        receipt && !find(chatEvent),
      ],
    );
  });
}
export async function startKickReceiptTest(db, id) {
  if (!receiptEnabled()) throw httpError(409, "receipt_not_enabled");
  await db.tx(async (tx) => {
    const ch = await one(tx, "SELECT * FROM channel WHERE id=$1 FOR UPDATE", [
      id,
    ]);
    if (!ch?.vault || !ch.broadcaster || ch.mode !== "simulation")
      throw httpError(409, "receipt_requires_connected_simulation");
    if (ch.receipt_until || ch.subscription)
      throw httpError(409, "receipt_already_pending");
    await tx.query("DELETE FROM kick_receipt WHERE channel=$1", [id]);
    await tx.query(
      "UPDATE channel SET receipt_until=$2,receipt_owns_subscription=false WHERE id=$1",
      [id, now() + receiptWindow],
    );
  });
  try {
    await checkSubscription(db, id);
  } catch (error) {
    await stopKickReceiptTest(db, id, true);
    throw error;
  }
}

export async function stopKickReceiptTest(db, id, stopNow = false) {
  if (stopNow)
    await db.query(
      "UPDATE channel SET receipt_until=LEAST(receipt_until,$2) WHERE id=$1 AND receipt_until>0",
      [id, now()],
    );
  await db.tx(async (tx) => {
    const ch = await one(tx, "SELECT * FROM channel WHERE id=$1 FOR UPDATE", [
      id,
    ]);
    if (!ch?.receipt_until || receiving(ch)) return;
    if (ch.receipt_owns_subscription && ch.subscription && ch.vault) {
      const token = await access(tx, ch);
      try {
        await call(
          api +
            "/events/subscriptions?id=" +
            encodeURIComponent(ch.subscription),
          {
            method: "DELETE",
            headers: auth(token.access_token),
          },
        );
      } catch (error) {
        if (error.providerStatus !== 404) throw error;
      }
    }
    await tx.query(
      "UPDATE channel SET receipt_until=0,receipt_owns_subscription=false,subscription=NULL,health=CASE WHEN vault IS NULL THEN 'offline' ELSE 'connected' END WHERE id=$1",
      [id],
    );
  });
}
export async function disconnect(db, id) {
  await db.tx(async (tx) => {
    await one(
      tx,
      "SELECT channel FROM action_gate WHERE channel=$1 FOR UPDATE",
      [id],
    );
    await tx.query(
      "UPDATE channel SET stopped=true,mode='simulation',version=version+1,health='disconnecting' WHERE id=$1",
      [id],
    );
  });
  await db.tx(async (tx) => {
    const ch = await one(tx, "SELECT * FROM channel WHERE id=$1 FOR UPDATE", [
      id,
    ]);
    if (ch.vault) {
      const t = unseal(ch.vault);
      for (const subscription of [
        ch.subscription,
        ch.stream_subscription,
      ].filter(Boolean)) {
        try {
          await call(
            api +
              "/events/subscriptions?id=" +
              encodeURIComponent(subscription),
            { method: "DELETE", headers: auth(t.access_token) },
          );
        } catch (e) {
          if (![401, 404].includes(e.providerStatus)) throw e;
        }
      }
      for (const hint of ["refresh_token", "access_token"]) {
        try {
          await call(
            oauth +
              "/revoke?" +
              new URLSearchParams({ token: t[hint], token_hint_type: hint }),
            {
              method: "POST",
              headers: { "content-type": "application/x-www-form-urlencoded" },
            },
          );
        } catch (e) {
          if (![400, 401].includes(e.providerStatus)) throw e;
        }
      }
    }
    await purgeGrant(tx, id);
  });
}
let publicKey = null,
  keyTime = 0;
async function getPublicKey() {
  if (!publicKey || now() - keyTime > 300000) {
    const value = await call(api + "/public-key");
    publicKey = value.data?.public_key;
    if (!publicKey) throw httpError(503, "public_key_missing");
    keyTime = now();
  }
  return publicKey;
}
export function authenticateWebhook(headers, raw, pem, time = now()) {
  const id = headers["kick-event-message-id"],
    stamp = headers["kick-event-message-timestamp"],
    timestamp = Date.parse(stamp);
  if (
    typeof id !== "string" ||
    id.length > 128 ||
    !id ||
    !Number.isFinite(timestamp) ||
    Math.abs(time - timestamp) > 300000
  )
    throw httpError(401, "webhook_timestamp");
  const bytes = Buffer.concat([Buffer.from(id + "." + stamp + "."), raw]);
  if (
    !verify(
      "RSA-SHA256",
      bytes,
      pem,
      Buffer.from(headers["kick-event-signature"] || "", "base64"),
    )
  )
    throw httpError(401, "webhook_signature");
}
const validUser = (id) => Number.isSafeInteger(id) && id > 0;
export async function webhook(db, headers, raw, pem) {
  if (process.env.ENABLE_LIVE !== "true" && !receiptEnabled()) return;
  authenticateWebhook(headers, raw, pem || (await getPublicKey()));
  const eventType = headers["kick-event-type"];
  if (
    headers["kick-event-version"] !== "1" ||
    ![chatEvent, streamEvent].includes(eventType)
  )
    return;
  if (eventType === streamEvent) {
    const event = JSON.parse(raw.toString());
    if (!validUser(event.broadcaster?.user_id))
      throw httpError(400, "invalid_event");
    await db.tx(async (tx) => {
      const ch = await one(
        tx,
        "SELECT * FROM channel WHERE broadcaster=$1 FOR UPDATE",
        [event.broadcaster.user_id],
      );
      if (
        ch?.vault &&
        ch.mode === "autonomous" &&
        approved(ch.id) &&
        grantCurrent(ch) &&
        ch.stream_subscription &&
        ch.stream_subscription === headers["kick-event-subscription-id"]
      )
        await recordStreamEvent(tx, ch, event);
    });
    return;
  }
  const p = JSON.parse(raw.toString()),
    id = p.message_id;
  if (
    typeof id !== "string" ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(id) ||
    !validUser(p.broadcaster?.user_id) ||
    !validUser(p.sender?.user_id) ||
    typeof p.content !== "string" ||
    !p.content.length ||
    p.content.length > 4000 ||
    !Number.isFinite(Date.parse(p.created_at))
  )
    throw httpError(400, "invalid_event");
  await db.tx(async (tx) => {
    const ch = await one(
      tx,
      "SELECT * FROM channel WHERE broadcaster=$1 FOR UPDATE",
      [p.broadcaster.user_id],
    );
    if (
      !ch ||
      !grantCurrent(ch) ||
      !ch.vault ||
      !ch.subscription ||
      ch.subscription !== headers["kick-event-subscription-id"]
    )
      return;
    if (receiving(ch)) {
      await captureReceipt(tx, ch, p, headers["kick-event-message-id"]);
      return;
    }
    if (!liveProcessing(ch) || Date.parse(p.created_at) < ch.stream_started)
      return;
    const subject = String(p.sender.user_id),
      cfg = ch.settings;
    const ref = p.replies_to;
    let reply = null;
    if (
      typeof ref?.message_id === "string" &&
      ref.message_id !== id &&
      /^[a-zA-Z0-9_-]{1,128}$/.test(ref.message_id)
    ) {
      const stored = await one(
        tx,
        "SELECT content,subject FROM job WHERE channel=$1 AND id=$2 AND source='live'",
        [ch.id, ref.message_id],
      );
      const parentSubject = validUser(ref.sender?.user_id)
        ? String(ref.sender.user_id)
        : stored?.subject;
      if (
        parentSubject &&
        !ref.sender?.is_anonymous &&
        (!stored || stored.subject === parentSubject)
      ) {
        const excluded = await one(
          tx,
          "SELECT 1 FROM optout WHERE channel=$1 AND subject=$2",
          [ch.id, parentSubject],
        );
        const text = stored ? stored.content : ref.content;
        if (!excluded && typeof text === "string")
          reply = text.trim().slice(0, 240) || null;
      }
    }
    const badges = p.sender.identity?.badges;
    await enqueue(tx, ch, [
      {
        id,
        event: headers["kick-event-message-id"],
        source: "live",
        content: p.content,
        reply,
        author: null,
        badges: chatBadges(p.sender),
        subject,
        exempt:
          p.sender.user_id === p.broadcaster.user_id ||
          p.sender.is_anonymous ||
          cfg.trusted?.includes(subject) ||
          (cfg.exemptMods !== false &&
            (!Array.isArray(badges) ||
              badges.some(
                (x) => x?.type === "moderator" || x?.type === "broadcaster",
              ))),
        created: Math.min(Date.parse(p.created_at), now()),
        received: now(),
      },
    ]);
    await tx.query("UPDATE channel SET last_event=$2 WHERE id=$1", [
      ch.id,
      now(),
    ]);
  });
}
export function actionRequest(ch, j, d, reverse = false) {
  if (
    !ch.broadcaster ||
    !validUser(Number(j.subject)) ||
    String(ch.broadcaster) === j.subject ||
    j.channel !== ch.id ||
    d.channel !== ch.id ||
    d.id !== j.id ||
    j.source !== "live"
  )
    throw Error("identity_mismatch");
  if (d.action === "delete" && !reverse)
    return [api + "/chat/" + encodeURIComponent(j.id), { method: "DELETE" }];
  if (!["timeout", "ban"].includes(d.action)) throw Error("invalid_action");
  const body = {
    broadcaster_user_id: Number(ch.broadcaster),
    user_id: Number(j.subject),
  };
  if (!reverse && d.action === "timeout") {
    if (!Number.isInteger(d.minutes) || d.minutes < 1 || d.minutes > 10080)
      throw Error("invalid_duration");
    body.duration = d.minutes;
  }
  return [
    api + "/moderation/bans",
    { method: reverse ? "DELETE" : "POST", body: JSON.stringify(body) },
  ];
}
export async function executeKick(ch, j, d, token, reverse) {
  const [url, options] = actionRequest(ch, j, d, reverse);
  return call(url, { ...options, headers: auth(token) });
}
