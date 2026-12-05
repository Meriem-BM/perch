import type { ChannelId } from "./types.ts";

/** Every channel Perch can speak on. Add an ID here when its adapter lands (e.g. "email", "whatsapp"). */
export const CHANNEL_IDS = ["telegram"] as const;

export function isChannelId(value: string): value is ChannelId {
  return CHANNEL_IDS.some((id) => id === value);
}

/** Longest inbound text accepted from any channel (the agent trims further). */
export const MAX_INBOUND_TEXT = 4000;

/**
 * Longest button payload. Set by the strictest channel (Telegram callback_data: 64 bytes), so a
 * button made once works everywhere.
 */
export const MAX_BUTTON_DATA = 64;

/** Link codes: short enough to type, no look-alike characters (0/O, 1/I/L). */
export const LINK_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const LINK_CODE_LENGTH = 8;
