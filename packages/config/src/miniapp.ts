import { ConfigError } from "@perch/common";

import { telegramToken } from "./channels.ts";
import type { Env } from "./env.ts";

/**
 * The Telegram mini app, off unless MINIAPP_URL is set. `url` is its public https address (the
 * gateway puts it on buttons); `botToken` checks the signature on each user's launch data (the
 * worker). Holds the bot token: never log this object.
 */
export type MiniappConfig = { url: string; botToken: string } | null;

export function miniappConfig(env: Env = process.env): MiniappConfig {
  // Always with a trailing slash: the app is served from a folder, and buttons append "?tab=...".
  const url = env.MINIAPP_URL?.trim().replace(/\/?$/, "/");
  if (!url || url === "/") return null;
  if (!/^https:\/\/[^\s/]+(\/\S*)?$/.test(url)) throw new ConfigError("MINIAPP_URL must be an https URL");
  return { url, botToken: telegramToken(env) };
}
