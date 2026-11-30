import jwt from "jsonwebtoken";
import { env } from "@channelbase/config";

export interface AccessTokenClaims {
  sub: string; // userId
  role: "USER" | "ADMIN";
  sessionId: string;
}

const TOKEN_TTL = "7d";
// Pinned so a token can never pick its own verification algorithm.
const ALGORITHM = "HS256";

export function signAccessToken(claims: AccessTokenClaims): string {
  return jwt.sign(claims, env.JWT_SECRET, { expiresIn: TOKEN_TTL, algorithm: ALGORITHM });
}

export function verifyAccessToken(token: string): AccessTokenClaims {
  return jwt.verify(token, env.JWT_SECRET, { algorithms: [ALGORITHM] }) as AccessTokenClaims;
}
