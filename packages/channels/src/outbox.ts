// Outbox: every message is written to Postgres first (in the same transaction as the state change
// that caused it), then a gateway delivers it through the right channel. A restart neither drops
// messages nor creates them twice. Delivery is at-least-once: a crash between send and mark can
// repeat one message.

import { sql } from "kysely";

import { errorMessage, type Logger } from "@perch/common";
import type { Db } from "@perch/db";

import { isChannelId } from "./constants.ts";
import type { Channel, ChannelId, Conversation, OutboundMessage } from "./types.ts";

const MAX_ATTEMPTS = 8;
const BATCH_SIZE = 50;

/** Queues a reply in the conversation it answers. */
export async function queueReply(db: Db, to: Conversation, message: OutboundMessage): Promise<void> {
  await db
    .insertInto("outbox")
    .values({
      user_id: to.userId,
      channel: to.channel,
      address: to.address,
      text: message.text,
      buttons: buttonsJson(message),
    })
    .execute();
}

/** Queues a notice for a user, delivered wherever they were last seen. */
export async function notifyUser(db: Db, userId: bigint, message: OutboundMessage): Promise<void> {
  await db
    .insertInto("outbox")
    .values({ user_id: userId, text: message.text, buttons: buttonsJson(message) })
    .execute();
}

const buttonsJson = (message: OutboundMessage) =>
  message.buttons?.length
    ? JSON.stringify(
        message.buttons.map((button) =>
          "data" in button ? { label: button.label, data: button.data } : { label: button.label, app: button.app },
        ),
      )
    : null;

/**
 * Sends pending messages oldest first through the channels this process serves; messages for
 * other channels are left for their own gateway. Returns how many were sent.
 */
export async function deliverOutbox(
  db: Db,
  channels: ReadonlyMap<ChannelId, Channel>,
  logger: Logger,
): Promise<number> {
  const rows = await db
    .selectFrom("outbox")
    // A notice (no channel) goes to the identity the user was last seen on.
    .leftJoinLateral(
      (eb) =>
        eb
          .selectFrom("user_identities")
          .select(["channel", "reply_address"])
          .whereRef("user_identities.user_id", "=", "outbox.user_id")
          .orderBy("last_seen_at", "desc")
          .limit(1)
          .as("latest"),
      (join) => join.on("outbox.channel", "is", null),
    )
    .select((eb) => [
      "outbox.id",
      "outbox.text",
      "outbox.buttons",
      eb.fn.coalesce("outbox.channel", "latest.channel").as("channel"),
      eb.fn.coalesce("outbox.address", "latest.reply_address").as("address"),
    ])
    .where("outbox.sent_at", "is", null)
    .where("outbox.attempts", "<", MAX_ATTEMPTS)
    .orderBy("outbox.id")
    .limit(BATCH_SIZE)
    .execute();
  const failedAttempt = (id: bigint) =>
    db
      .updateTable("outbox")
      .set((eb) => ({ attempts: eb("attempts", "+", 1) }))
      .where("id", "=", id)
      .execute();
  const blocked = new Set<string>(); // keep per-conversation order: after a failure, skip it this round
  let sent = 0;
  for (const row of rows) {
    if (!row.channel || !row.address) {
      await failedAttempt(row.id);
      logger.warn("outbox message has no reachable identity", { id: row.id });
      continue;
    }
    const channel = isChannelId(row.channel) ? channels.get(row.channel) : undefined;
    const conversation = `${row.channel}:${row.address}`;
    if (!channel || blocked.has(conversation)) continue;
    try {
      await channel.send(row.address, { text: row.text, ...(row.buttons ? { buttons: row.buttons } : {}) });
      await db
        .updateTable("outbox")
        .set({ sent_at: sql`now()` })
        .where("id", "=", row.id)
        .execute();
      sent++;
    } catch (error) {
      blocked.add(conversation);
      await failedAttempt(row.id);
      logger.warn("outbox send failed", { id: row.id, channel: row.channel, error: errorMessage(error) });
    }
  }
  return sent;
}

/** The channels a gateway serves, by ID. */
export const channelMap = (channels: readonly Channel[]): ReadonlyMap<ChannelId, Channel> =>
  new Map(channels.map((channel) => [channel.id, channel]));
