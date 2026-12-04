// Which chat channels a gateway serves. Each is on when its credentials are set; at least one must be.
// A new channel adds its block here (e.g. email: SMTP/IMAP settings; whatsapp: a Cloud API token).

import { ConfigError } from "@perch/common";

import type { Env } from "./env.ts";

export type TelegramConfig = { token: string };

/** Holds channel credentials: never log this object. */
export type ChannelsConfig = { telegram: TelegramConfig | null };

export function channelsConfig(env: Env = process.env): ChannelsConfig {
  const config: ChannelsConfig = { telegram: env.TELEGRAM_BOT_TOKEN ? { token: telegramToken(env) } : null };
  if (!Object.values(config).some(Boolean)) {
    throw new ConfigError("no chat channel is configured: set TELEGRAM_BOT_TOKEN");
  }
  return config;
}

/** The BotFather token. It is part of every Telegram API URL: never log it. */
export function telegramToken(env: Env): string {
  const token = env.TELEGRAM_BOT_TOKEN?.trim() ?? "";
  if (!/^\d+:[A-Za-z0-9_-]{30,}$/.test(token)) {
    throw new ConfigError("TELEGRAM_BOT_TOKEN does not look like a BotFather token");
  }
  return token;
}
