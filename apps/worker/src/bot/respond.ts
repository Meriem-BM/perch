import type { Button, Conversation } from "@perch/channels";

import type { BotDeps } from "./types.ts";

/** Sends text (and optional buttons) into the conversation. */
export const say = (deps: BotDeps, to: Conversation, text: string, buttons?: readonly Button[]): Promise<void> =>
  deps.reply(to, buttons ? { text, buttons } : { text });
