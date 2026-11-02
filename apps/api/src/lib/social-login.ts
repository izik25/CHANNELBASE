import { google } from "googleapis";
import { env } from "@channelbase/config";

/**
 * "Continue with Google" sign-in for the web app, using the server-side
 * authorization-code flow: /auth/google/start redirects to Google, Google calls
 * back to the API, and we verify the returned id_token before trusting any
 * identity claim in it.
 */

export interface GoogleIdentity {
  googleId: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
}

export function isGoogleConfigured(): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

function googleClient() {
  return new google.auth.OAuth2(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, `${env.API_URL}/auth/google/callback`);
}

export function googleAuthorizationUrl(state: string): string {
  return googleClient().generateAuthUrl({
    scope: ["openid", "email", "profile"],
    state,
    nonce: state,
    prompt: "select_account",
  });
}

export async function exchangeGoogleCode(code: string, expectedNonce: string): Promise<GoogleIdentity> {
  const client = googleClient();
  const { tokens } = await client.getToken(code);
  if (!tokens.id_token) throw new Error("Google did not return an id_token.");

  const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: env.GOOGLE_CLIENT_ID });
  const payload = ticket.getPayload();
  if (!payload?.sub) throw new Error("Google id_token has no subject.");
  if (payload.nonce !== expectedNonce) throw new Error("Google id_token nonce mismatch.");

  return {
    googleId: payload.sub,
    email: payload.email ?? null,
    emailVerified: payload.email_verified === true,
    name: payload.name ?? null,
  };
}
