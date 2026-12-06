// Gateway-to-worker requests are signed: HMAC-SHA256 over "timestamp.body" with a shared secret.
// Workers reject unsigned, tampered, or stale requests, so the public URL in ENS can only be driven
// by the gateway.

import { createHmac, timingSafeEqual } from "node:crypto";

import { MAX_CLOCK_SKEW_MS } from "./constants.ts";

export type RequestSignature = { timestamp: string; signature: string };

export function signRequest(secret: string, body: string, now: number = Date.now()): RequestSignature {
  return { timestamp: String(now), signature: hmac(secret, `${now}.${body}`) };
}

export function verifyRequest(
  secret: string,
  body: string,
  timestamp: string | undefined,
  signature: string | undefined,
  now: number = Date.now(),
): boolean {
  if (!timestamp || !signature || !/^\d{1,16}$/.test(timestamp) || !/^[0-9a-f]{64}$/.test(signature)) return false;
  if (Math.abs(now - Number(timestamp)) > MAX_CLOCK_SKEW_MS) return false;
  const expected = Buffer.from(hmac(secret, `${timestamp}.${body}`), "hex");
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

const hmac = (secret: string, payload: string) => createHmac("sha256", secret).update(payload).digest("hex");
