import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const createSessionToken = (): string => randomBytes(32).toString("base64url");

const API_TOKEN_PREFIX = "sonar_pat_";

export const createApiToken = (): string => `${API_TOKEN_PREFIX}${createSessionToken()}`;

export const isApiToken = (token: string): boolean => token.startsWith(API_TOKEN_PREFIX);

export const hashToken = (token: string): string =>
  createHash("sha256").update(token).digest("hex");

const csrfKey = (secret: string): Buffer =>
  createHash("sha256").update(`sonar-csrf\0${secret}`).digest();

export const deriveCsrfToken = (secret: string, token: string): string =>
  createHmac("sha256", csrfKey(secret)).update(token).digest("base64url");

export const csrfMatches = (expected: string, received: string | undefined): boolean => {
  if (received === undefined) return false;
  const left = Buffer.from(expected);
  const right = Buffer.from(received);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
};
