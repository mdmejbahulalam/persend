// Push delivery through Firebase Cloud Messaging, which also reaches Apple devices. Off until configured.
import { readFileSync } from "node:fs";
import type { ServerEnv } from "@persend/shared";
import { importPKCS8, SignJWT } from "jose";

export interface PushMessage { title: string; data: Record<string, string> }
export interface PushProvider {
  /** "gone" means the device no longer exists and its token should be forgotten. */
  send(token: string, message: PushMessage): Promise<"sent" | "gone">;
}

export function fcmPush(env: ServerEnv, request: typeof fetch = fetch): PushProvider | null {
  if (!env.FCM_SERVICE_ACCOUNT_FILE) return null;
  const account = JSON.parse(readFileSync(env.FCM_SERVICE_ACCOUNT_FILE, "utf8")) as { project_id: string; client_email: string; private_key: string };
  if (!account.project_id || !account.client_email || !account.private_key) throw new Error("FCM_SERVICE_ACCOUNT_FILE is not a service account key");
  let cached: { token: string; until: number } | null = null;

  async function accessToken() {
    if (cached && cached.until > Date.now()) return cached.token;
    const assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/firebase.messaging" })
      .setProtectedHeader({ alg: "RS256", typ: "JWT" }).setIssuer(account.client_email).setAudience("https://oauth2.googleapis.com/token")
      .setIssuedAt().setExpirationTime("1h").sign(await importPKCS8(account.private_key, "RS256"));
    const res = await request("https://oauth2.googleapis.com/token", {
      method: "POST", signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
    });
    if (!res.ok) throw new Error(`push sign-in failed (${res.status})`);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    cached = { token: body.access_token, until: Date.now() + (body.expires_in - 60) * 1000 };
    return cached.token;
  }

  return {
    async send(token, message) {
      const res = await request(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
        method: "POST", signal: AbortSignal.timeout(10_000),
        headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json" },
        body: JSON.stringify({ message: { token, notification: { title: message.title }, data: message.data } }),
      });
      if (res.status === 404) return "gone";
      if (!res.ok) throw new Error(`push failed (${res.status})`);
      return "sent";
    },
  };
}
