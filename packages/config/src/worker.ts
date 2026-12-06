import type { Address } from "viem";

import { ConfigError } from "@perch/common";

import { address, type Env, integer, isLoopbackHttp, optional, required } from "./env.ts";

export const WORKER_NAME_PATTERN = /^[a-z0-9-]{1,20}$/;

/** GATEWAY_SECRET signs gateway-to-worker requests: never log this object. */
export type WorkerConfig = {
  name: string;
  address: Address;
  url: string;
  port: number;
  gatewaySecret: string;
  watchIntervalMs: number;
  /** Take over automatically when the current worker is gone (needs ENS_RESOLVER and ENS_ADMIN_ADDRESS). */
  failover: boolean;
};

export function gatewaySecret(env: Env): string {
  const secret = required(env, "GATEWAY_SECRET");
  if (secret.length < 32) throw new ConfigError("GATEWAY_SECRET must be at least 32 characters");
  return secret;
}

function flag(env: Env, key: string): boolean {
  const value = optional(env, key, "false");
  if (value !== "true" && value !== "false") throw new ConfigError(`${key} must be true or false`);
  return value === "true";
}

export function workerConfig(env: Env = process.env): WorkerConfig {
  const name = required(env, "WORKER_NAME");
  if (!WORKER_NAME_PATTERN.test(name)) throw new ConfigError("WORKER_NAME must be lowercase letters, digits, dashes");
  const publicUrl = required(env, "WORKER_URL").replace(/\/$/, "");
  if (!/^https:\/\/[^\s/]+(\/\S*)?$/.test(publicUrl) && !isLoopbackHttp(publicUrl)) {
    throw new ConfigError("WORKER_URL must be the worker's public https URL");
  }
  return {
    name,
    address: address("WORKER_ADDRESS", required(env, "WORKER_ADDRESS")),
    url: publicUrl,
    port: integer("PORT", optional(env, "PORT", "8080"), 1, 65535),
    gatewaySecret: gatewaySecret(env),
    watchIntervalMs: integer("WATCH_INTERVAL_MS", optional(env, "WATCH_INTERVAL_MS", "12000"), 2000, 3_600_000),
    failover: flag(env, "FAILOVER"),
  };
}
