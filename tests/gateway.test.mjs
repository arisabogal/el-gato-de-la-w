import assert from "node:assert/strict";
import { test } from "node:test";
import relay from "../deploy/vercel-jev/api/jev.js";

// Verify the configuration and authentication boundary without sending any inference.
test("the Vercel relay requires its deployment flag, shared secret and runtime OIDC", async () => {
  const env = { ...process.env };
  const fetch = globalThis.fetch;
  const secret = "a".repeat(64);
  const token = "test.oidc.token";
  function request(method, headers = {}, body) {
    return relay.fetch(
      new Request("https://example.test/api/jev", { method, headers, body }),
    );
  }
  try {
    Object.assign(process.env, {
      VERCEL: "1",
      GATEWAY_RELAY_SECRET: secret,
      GATEWAY_RELAY_ENABLED: "false",
    });
    const authorization = { Authorization: `Bearer ${secret}` };
    const headers = {
      ...authorization,
      "x-vercel-oidc-token": token,
      "Content-Type": "application/json",
    };
    assert.equal((await request("HEAD")).status, 401);
    assert.equal((await request("HEAD", headers)).status, 503);
    process.env.GATEWAY_RELAY_ENABLED = "true";
    assert.equal((await request("HEAD", authorization)).status, 503);
    assert.equal((await request("HEAD", headers)).status, 204);
    assert.equal(
      (
        await request(
          "POST",
          headers,
          JSON.stringify({ model: "another", questions: {} }),
        )
      ).status,
      400,
    );
    globalThis.fetch = async (url, options) => {
      assert.equal(url, "https://ai-gateway.vercel.sh/typesafe/v1/systemone");
      assert.equal(options.headers.authorization, `Bearer ${token}`);
      assert.equal(options.redirect, "error");
      return new Response(null, {
        status: 429,
        headers: { "Retry-After": "2" },
      });
    };
    const result = await request(
      "POST",
      headers,
      JSON.stringify({ model: "typesafe-ai/jev-1.14.0", questions: {} }),
    );
    assert.equal(result.status, 429);
    assert.equal(result.headers.get("retry-after"), "2");
  } finally {
    for (const key of [
      "VERCEL",
      "GATEWAY_RELAY_SECRET",
      "GATEWAY_RELAY_ENABLED",
    ]) {
      if (env[key] === undefined) delete process.env[key];
      else process.env[key] = env[key];
    }
    globalThis.fetch = fetch;
  }
});
