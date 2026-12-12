import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";

export const COOKIE_NAME = "sid";
export const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;
const MIN_SECRET_LENGTH = 32;
const RECOVERY_BYTES = 16;
const RECOVERY_HEX_LENGTH = RECOVERY_BYTES * 2;

export interface AuthenticatedRequest extends Request {
  userId: string;
}

/**
 * Reads and validates SESSION_SECRET from environment variables.
 */
export function getSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (typeof secret !== "string" || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`SESSION_SECRET must be a string of at least ${MIN_SECRET_LENGTH} characters.`);
  }
  return secret;
}

/**
 * Computes an HMAC-SHA256 signature for a userId and returns `${userId}.${sig}`.
 */
export function signUserId(userId: string): string {
  const sig = crypto.createHmac("sha256", getSecret()).update(userId).digest("base64url");
  return `${userId}.${sig}`;
}

/**
 * Verifies a signed session token and returns the userId or null.
 */
export function verifySignedToken(token: unknown): string | null {
  if (typeof token !== "string") {
    return null;
  }
  const dotIndex = token.lastIndexOf(".");
  if (dotIndex <= 0 || dotIndex === token.length - 1) {
    return null;
  }

  const userId = token.slice(0, dotIndex);
  const providedSig = token.slice(dotIndex + 1);
  const expectedSig = crypto.createHmac("sha256", getSecret()).update(userId).digest("base64url");

  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (providedBuf.length !== expectedBuf.length) {
    return null;
  }
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return null;
  }
  return userId;
}

/**
 * Parses a Cookie header string into a key-value map.
 */
export function parseCookies(cookieHeader: unknown): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (typeof cookieHeader !== "string" || cookieHeader.trim().length === 0) {
    return cookies;
  }

  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const eqIndex = pair.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const key = pair.slice(0, eqIndex).trim();
    const rawVal = pair.slice(eqIndex + 1).trim();
    if (!key) {
      continue;
    }
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch {
      cookies[key] = rawVal;
    }
  }
  return cookies;
}

/**
 * Sets the signed HttpOnly session cookie on the response.
 */
export function setSessionCookie(res: Response, userId: string): void {
  const token = signUserId(userId);
  const parts = [
    `${COOKIE_NAME}=${token}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${COOKIE_MAX_AGE}`,
  ];
  if (process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL)) {
    parts.push("Secure");
  }
  res.setHeader("Set-Cookie", parts.join("; "));
}

/**
 * Generates a 128-bit recovery code formatted as XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX.
 */
export function generateRecoveryCode(): string {
  const hex = crypto.randomBytes(RECOVERY_BYTES).toString("hex").toUpperCase();
  const groups = hex.match(/.{1,4}/g);
  return groups ? groups.join("-") : hex;
}

/**
 * Normalizes and hashes a recovery code with HMAC-SHA256, or returns null if invalid.
 */
export function hashRecoveryCode(code: unknown): string | null {
  if (typeof code !== "string") {
    return null;
  }
  const normalized = code.replace(/[^0-9a-fA-F]/g, "").toUpperCase();
  if (normalized.length !== RECOVERY_HEX_LENGTH) {
    return null;
  }
  return crypto.createHmac("sha256", getSecret()).update(`recovery:${normalized}`).digest("hex");
}

/**
 * Express middleware that ensures every request has a verified req.userId.
 */
export function sessionMiddleware(req: Request, res: Response, next: NextFunction): void {
  const cookies = parseCookies(req.headers.cookie);
  let userId = verifySignedToken(cookies[COOKIE_NAME]);
  if (!userId) {
    userId = crypto.randomUUID();
    setSessionCookie(res, userId);
  }
  (req as AuthenticatedRequest).userId = userId;
  next();
}
