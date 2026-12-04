import { type ChannelsConfig, channelsConfig } from "./channels.ts";
import { ensName } from "./ens.ts";
import type { Env } from "./env.ts";
import { miniappConfig } from "./miniapp.ts";
import { gatewaySecret } from "./worker.ts";

/** Holds channel credentials and the gateway secret: never log this object. */
export type GatewayConfig = {
  channels: ChannelsConfig;
  gatewaySecret: string;
  ensName: string;
  /** The mini app's public URL, when it is on. */
  miniappUrl: string | null;
};

export function gatewayConfig(env: Env = process.env): GatewayConfig {
  return {
    channels: channelsConfig(env),
    gatewaySecret: gatewaySecret(env),
    ensName: ensName(env),
    miniappUrl: miniappConfig(env)?.url ?? null,
  };
}
