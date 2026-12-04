import { WorkOS } from "@workos-inc/node";

export const workosCallbackPath = "/api/auth/workos/callback";

export function workosIdentity() {
  const clientId = process.env.WORKOS_CLIENT_ID?.trim();
  if (!clientId) return null;
  const origin = process.env.APP_ORIGIN;
  if (!origin || new URL(origin).origin !== origin)
    throw Error("WorkOS requires APP_ORIGIN to be an exact origin.");
  const redirectUri = origin + workosCallbackPath;
  const workos = new WorkOS({
    clientId,
    apiKey: process.env.WORKOS_API_KEY?.trim() || undefined,
    issuer:
      process.env.WORKOS_ISSUER?.trim() ||
      "https://api.workos.com/user_management/" + clientId,
    maxRetries: 0,
    timeout: 8000,
  });
  return {
    authorize() {
      return workos.userManagement.getAuthorizationUrlWithPKCE({
        provider: "authkit",
        screenHint: "sign-in",
        redirectUri,
        clientId,
      });
    },
    async identify(code, codeVerifier) {
      const { user, accessToken, impersonator } =
        await workos.userManagement.authenticateWithCode({
          clientId,
          code,
          codeVerifier,
        });
      if (!user.emailVerified || impersonator) return null;
      const claims = await workos.userManagement.verifyAccessToken(accessToken);
      if (
        !claims ||
        claims.sub !== user.id ||
        claims.client_id !== clientId ||
        !claims.sid
      )
        return null;
      return { id: user.id, email: user.email, sessionId: claims.sid };
    },
    logoutUrl(sessionId) {
      return workos.userManagement.getLogoutUrl({
        sessionId,
        returnTo: origin + "/",
      });
    },
  };
}
