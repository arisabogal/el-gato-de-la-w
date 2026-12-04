import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import { database } from "../server/db.mjs";
import { application } from "../server/http.mjs";
import { createChannel } from "../server/studio.mjs";
import { workosIdentity } from "../server/workos.mjs";

test("AuthKit grants access only to assigned channels and binds each callback to its browser", async (t) => {
  const origin = "http://localhost:4317";
  process.env.APP_ORIGIN = origin;
  process.env.WORKOS_CLIENT_ID = "client_authkit_fixture";
  const moderator = {
    name: "moderator-one",
    workosEmail: "mod@example.com",
    channels: { assigned: "moderator" },
  };
  process.env.OPERATORS = JSON.stringify([moderator]);
  const db = await database("", "memory://");
  await createChannel(db, "assigned", "Assigned");
  await createChannel(db, "other", "Other");
  const attempts = [];
  const identity = {
    ...workosIdentity(),
    identify(code, verifier) {
      attempts.push({ code, verifier });
      if (code === "invalid") return null;
      if (code === "owner")
        return {
          id: "user_owner",
          email: "owner@example.com",
          sessionId: "owner_session",
        };
      if (code === "new" || code === "replacement")
        return {
          id: "user_" + code,
          email: "NEW@example.com",
          sessionId: "moderator_session",
        };
      return {
        id: "user_test",
        email: code === "unknown" ? "other@example.com" : "Mod@example.com",
        sessionId: "session_test",
      };
    },
    logoutUrl(sid) {
      assert.equal(sid, "session_test");
      return "https://example.com/logout";
    },
  };
  const server = application(db, { identity }).listen(0, "127.0.0.1");
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await db.close();
  });
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const get = (path, cookie) =>
    fetch(base + path, {
      redirect: "manual",
      headers: cookie ? { cookie } : {},
    });
  const post = (path, body, cookie) =>
    fetch(base + path, {
      method: "POST",
      headers: {
        origin,
        "x-gato-request": "1",
        "content-type": "application/json",
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    });
  async function start(returnTo) {
    const response = await get(
      "/api/auth/workos/login?returnTo=" + encodeURIComponent(returnTo),
    );
    assert.equal(response.status, 303);
    const cookie = response.headers.get("set-cookie");
    assert.match(cookie, /HttpOnly; SameSite=Lax/);
    assert.match(cookie, /Path=\/api\/auth\/workos\/callback/);
    const authorization = new URL(response.headers.get("location"));
    assert.equal(
      authorization.searchParams.get("code_challenge_method"),
      "S256",
    );
    return {
      state: authorization.searchParams.get("state"),
      challenge: authorization.searchParams.get("code_challenge"),
      cookie: cookie.split(";")[0],
    };
  }
  const callback = (attempt, code) =>
    "/api/auth/workos/callback?state=" + attempt.state + "&code=" + code;

  assert.deepEqual(await (await get("/api/auth/options")).json(), {
    workos: true,
    operatorKey: false,
  });
  assert.equal((await post("/api/login", { key: "ineligible" })).status, 401);
  assert.equal((await get("/api/session")).status, 401);
  const attempt = await start("/revision/");
  const unbound = await get(
    callback(attempt, "valid"),
    "gato_workos_flow=" + "x".repeat(43),
  );
  assert.equal(unbound.headers.get("location"), "/?auth=workos_expired");
  assert.equal(attempts.length, 0);
  const success = await get(callback(attempt, "valid"), attempt.cookie);
  assert.equal(success.status, 303);
  assert.equal(success.headers.get("location"), "/revision/");
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].code, "valid");
  assert.equal(
    createHash("sha256").update(attempts[0].verifier).digest("base64url"),
    attempt.challenge,
  );
  const session = success.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith("gato_session="))
    .split(";")[0];
  const sessionData = await (await get("/api/session", session)).json();
  assert.deepEqual(sessionData.channels, [
    { id: "assigned", role: "moderator" },
  ]);
  assert.equal((await get("/api/ch/assigned/state", session)).status, 200);
  assert.equal((await get("/api/ch/other/state", session)).status, 403);
  const deniedRule = await post("/api/ch/assigned/rules", {}, session);
  assert.equal(deniedRule.status, 403);
  assert.equal((await deniedRule.json()).error, "owner_required");
  const replay = await get(callback(attempt, "valid"), attempt.cookie);
  assert.equal(replay.headers.get("location"), "/?auth=workos_expired");
  assert.equal(attempts.length, 1);

  for (const code of ["invalid", "unknown"]) {
    const attempt = await start("/");
    const denied = await get(callback(attempt, code), attempt.cookie);
    assert.equal(denied.headers.get("location"), "/?auth=workos_denied");
    assert.ok(
      !denied.headers
        .getSetCookie()
        .some((cookie) => cookie.startsWith("gato_session=")),
    );
  }
  const hostileReturn = await start("https://example.com/");
  const defaultReturn = await get(
    callback(hostileReturn, "valid"),
    hostileReturn.cookie,
  );
  assert.equal(defaultReturn.headers.get("location"), "/");
  process.env.OPERATORS = JSON.stringify([
    { ...moderator, channels: { assigned: "viewer" } },
  ]);
  assert.equal((await post("/api/ch/assigned/stop", {}, session)).status, 403);
  process.env.OPERATORS = "[]";
  assert.equal((await get("/api/session", session)).status, 401);
  process.env.OPERATORS = JSON.stringify([moderator]);
  assert.deepEqual(await (await post("/api/logout", {}, session)).json(), {
    ok: true,
    redirect: "https://example.com/logout",
  });
  assert.equal((await get("/api/session", session)).status, 401);

  await t.test(
    "owners authorize and revoke verified moderators for one channel",
    async () => {
      process.env.OPERATORS = JSON.stringify([
        moderator,
        {
          name: "owner",
          workosEmail: "owner@example.com",
          channels: { assigned: "owner" },
        },
      ]);
      const teamPath = "/api/ch/assigned/moderators";
      const authorization = (email) => ({ operation: "authorize", email });
      async function signIn(code) {
        const flow = await start("/configuracion/");
        return get(callback(flow, code), flow.cookie);
      }
      const cookieFrom = (response) =>
        response.headers
          .getSetCookie()
          .find((cookie) => cookie.startsWith("gato_session="))
          ?.split(";")[0];

      const owner = cookieFrom(await signIn("owner"));
      assert.ok(owner);
      assert.deepEqual(await (await get(teamPath, owner)).json(), {
        workosReady: true,
        managed: [],
        configured: [{ name: "moderator-one", email: "mod@example.com" }],
      });
      assert.equal((await get("/api/ch/other/moderators", owner)).status, 403);
      assert.equal(
        (await post(teamPath, authorization("mod@example.com"), owner)).status,
        409,
      );
      assert.equal(
        (
          await post(
            teamPath,
            { ...authorization("new@example.com"), role: "owner" },
            owner,
          )
        ).status,
        400,
      );
      const invite = await post(
        teamPath,
        authorization("NEW@example.com"),
        owner,
      );
      assert.equal(invite.status, 200);
      assert.deepEqual((await invite.json()).managed, [
        { email: "new@example.com", active: false },
      ]);

      const session = cookieFrom(await signIn("new"));
      assert.ok(session);
      assert.deepEqual(
        (await (await get("/api/session", session)).json()).channels,
        [{ id: "assigned", role: "moderator" }],
      );
      assert.equal((await get("/api/ch/other/state", session)).status, 403);
      assert.equal((await get(teamPath, session)).status, 403);
      assert.equal(
        (await post(teamPath, authorization("other@example.com"), session))
          .status,
        403,
      );
      assert.deepEqual((await (await get(teamPath, owner)).json()).managed, [
        { email: "new@example.com", active: true },
      ]);
      assert.equal(
        (await signIn("replacement")).headers.get("location"),
        "/?auth=workos_denied",
      );

      const revoked = await post(
        teamPath,
        { operation: "revoke", email: "new@example.com" },
        owner,
      );
      assert.deepEqual((await revoked.json()).managed, []);
      assert.equal((await get("/api/ch/assigned/state", session)).status, 401);
    },
  );
});
