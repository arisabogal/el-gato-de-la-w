import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";

export async function gatewayOidcToken() {
  const tokenFile = process.env.VERCEL_OIDC_ENV_FILE;
  const token = (
    tokenFile
      ? await readFile(tokenFile, "utf8")
          .then((text) => parseEnv(text).VERCEL_OIDC_TOKEN)
          .catch(() => undefined)
      : process.env.VERCEL_OIDC_TOKEN
  )?.trim();

  if (!token || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token))
    return { status: "missing", token: null };

  try {
    const claims = JSON.parse(
      Buffer.from(token.split(".")[1], "base64url").toString(),
    );
    if (
      !/^https:\/\/oidc\.vercel\.com(?:\/[\w-]+)?\/?$/.test(claims.iss) ||
      !Number.isFinite(claims.exp)
    )
      return { status: "missing", token: null };
    if (claims.exp * 1000 <= Date.now() + 5000)
      return { status: "expired", token: null };
    // AI Gateway verifies the signature and project claims.
    return { status: "available", token };
  } catch {
    return { status: "missing", token: null };
  }
}

export async function gatewayTransport() {
  const { GATEWAY_RELAY_URL: url, GATEWAY_RELAY_SECRET: secret } = process.env;
  if (url || secret) {
    try {
      const relay = new URL(url);
      if (
        relay.protocol === "https:" &&
        relay.pathname === "/api/jev" &&
        !relay.username &&
        !relay.password &&
        !relay.search &&
        !relay.hash &&
        /^[a-f0-9]{64}$/.test(secret ?? "")
      )
        return { status: "available", url: relay.href, token: secret };
    } catch {}
    return { status: "missing", token: null };
  }
  const direct = await gatewayOidcToken();
  return {
    ...direct,
    url: "https://ai-gateway.vercel.sh/typesafe/v1/systemone",
  };
}
