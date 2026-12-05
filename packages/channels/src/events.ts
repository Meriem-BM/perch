// Runtime validation for inbound events crossing a process boundary (gateway to worker).

import { z } from "zod";

import { CHANNEL_IDS, MAX_BUTTON_DATA, MAX_INBOUND_TEXT } from "./constants.ts";
import type { InboundEvent } from "./types.ts";

const base = {
  channel: z.enum(CHANNEL_IDS),
  address: z.string().min(1).max(320),
  externalUserId: z.string().min(1).max(128),
};

const InboundEventSchema = z.discriminatedUnion("kind", [
  z.object({ ...base, kind: z.literal("message"), text: z.string().max(MAX_INBOUND_TEXT) }).strict(),
  z.object({ ...base, kind: z.literal("button"), data: z.string().max(MAX_BUTTON_DATA) }).strict(),
]);

export function parseInboundEvent(json: unknown): InboundEvent | null {
  const parsed = InboundEventSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}
