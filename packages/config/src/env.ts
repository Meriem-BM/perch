// Primitives for reading environment variables. Config modules are the only code that reads
// process.env; everything else receives typed config objects.

import { type Address, getAddress } from "viem";

import { ConfigError } from "@perch/common";

export type Env = Readonly<Record<string, string | undefined>>;

export function required(env: Env, key: string): string {
  const value = env[key]?.trim();
  if (!value) throw new ConfigError(`${key} is required`);
  return value;
}

export function optional(env: Env, key: string, fallback: string): string {
  // An empty value counts as unset.
  return env[key]?.trim() || fallback; // eslint-disable-line @typescript-eslint/prefer-nullish-coalescing
}

export function url(key: string, value: string, protocols: readonly string[]): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new ConfigError(`${key} is not a URL`);
  }
  if (!protocols.includes(parsed.protocol)) throw new ConfigError(`${key} must use ${protocols.join(" or ")}`);
  return value;
}

export function plainDecimal(key: string, value: string): string {
  if (!/^\d+(\.\d+)?$/.test(value)) throw new ConfigError(`${key} must be a plain decimal number`);
  return value;
}

export function address(key: string, value: string): Address {
  try {
    return getAddress(value);
  } catch {
    throw new ConfigError(`${key} is not an address`);
  }
}

export function integer(key: string, value: string, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new ConfigError(`${key} must be an integer from ${min} to ${max}`);
  }
  return parsed;
}

/** http only for loopback addresses (local forks and tests); https everywhere else. */
export function isLoopbackHttp(value: string): boolean {
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(value);
}
