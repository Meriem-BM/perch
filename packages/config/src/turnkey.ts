import { type Env, optional, required, url } from "./env.ts";

/** Holds the API private key: never log this object. */
export type TurnkeyConfig = { baseUrl: string; organizationId: string; apiPublicKey: string; apiPrivateKey: string };

export function turnkeyConfig(env: Env = process.env): TurnkeyConfig {
  return {
    baseUrl: url("TURNKEY_API_BASE_URL", optional(env, "TURNKEY_API_BASE_URL", "https://api.turnkey.com"), ["https:"]),
    organizationId: required(env, "TURNKEY_ORGANIZATION_ID"),
    apiPublicKey: required(env, "TURNKEY_API_PUBLIC_KEY"),
    apiPrivateKey: required(env, "TURNKEY_API_PRIVATE_KEY"),
  };
}
