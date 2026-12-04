import type { Address } from "viem";

import { ConfigError } from "@perch/common";

import { address, type Env, optional, required } from "./env.ts";

export const PERCH_ENS_OWNER = "0x1312C557377a4b880228CC4d6aBe25576Ae07f67";

export function ensName(env: Env = process.env): string {
  const name = optional(env, "ENS_NAME", "perch.eth");
  if (!/^[a-z0-9-]+\.eth$/.test(name)) throw new ConfigError("ENS_NAME must be a second-level .eth name");
  return name;
}

export type EnsSetupConfig = { name: string; owner: Address; admin: Address };

/** For the one-time owner setup (before perch.eth has its own resolver). */
export function ensSetupConfig(env: Env = process.env): EnsSetupConfig {
  return {
    name: ensName(env),
    owner: address("ENS_OWNER_ADDRESS", optional(env, "ENS_OWNER_ADDRESS", PERCH_ENS_OWNER)),
    admin: address("ENS_ADMIN_ADDRESS", required(env, "ENS_ADMIN_ADDRESS")),
  };
}

export type EnsConfig = { name: string; resolver: Address; admin: Address };

/** For handoffs (after the owner setup). */
export function ensConfig(env: Env = process.env): EnsConfig {
  return {
    name: ensName(env),
    resolver: address("ENS_RESOLVER", required(env, "ENS_RESOLVER")),
    admin: address("ENS_ADMIN_ADDRESS", required(env, "ENS_ADMIN_ADDRESS")),
  };
}
