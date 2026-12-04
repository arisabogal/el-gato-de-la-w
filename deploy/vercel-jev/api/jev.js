import { timingSafeEqual } from "node:crypto";

const models = new Set(["typesafe-ai/jev-1.14.0", "typesafe-ai/jev-1.13.0"]);
const gateway = "https://ai-gateway.vercel.sh/typesafe/v1/systemone";
const jwt = /^[\w-]+\.[\w-]+\.[\w-]+$/;
const maxBytes = 64000;
const empty = (status, headers = {}) =>
  new Response(null, {
    status,
    headers: { "Cache-Control": "no-store", ...headers },
  });

export default {
  async fetch(request) {
    const expected = process.env.GATEWAY_RELAY_SECRET ?? "";
    const supplied = /^Bearer ([a-f0-9]{64})$/.exec(
      request.headers.get("authorization") ?? "",
    )?.[1];
    if (
      !/^[a-f0-9]{64}$/.test(expected) ||
      !supplied ||
      !timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))
    )
      return empty(401);
    if (process.env.GATEWAY_RELAY_ENABLED !== "true") return empty(503);
    if (request.method !== "POST" && request.method !== "HEAD")
      return empty(405, { Allow: "HEAD, POST" });
    const token = request.headers.get("x-vercel-oidc-token");
    if (process.env.VERCEL !== "1" || !jwt.test(token ?? "")) return empty(503);
    if (request.method === "HEAD") return empty(204);
    if (
      !request.headers.get("content-type")?.startsWith("application/json") ||
      !request.body
    )
      return empty(415);
    let body;
    try {
      const reader = request.body.getReader();
      const chunks = [];
      let size = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel();
          return empty(413);
        }
        chunks.push(value);
      }
      body = Buffer.concat(chunks, size);
      const parsed = JSON.parse(body);
      if (
        !parsed ||
        !models.has(parsed.model) ||
        !parsed.questions ||
        typeof parsed.questions !== "object" ||
        Array.isArray(parsed.questions)
      )
        return empty(400);
    } catch {
      return empty(400);
    }
    try {
      const result = await fetch(gateway, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(5500)]),
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
        },
        body,
      });
      const retry = result.headers.get("retry-after");
      if (!result.ok)
        return empty(result.status, retry ? { "Retry-After": retry } : {});
      return new Response(result.body, {
        headers: {
          "Cache-Control": "no-store",
          "Content-Type": "application/json",
        },
      });
    } catch {
      return empty(502);
    }
  },
};
