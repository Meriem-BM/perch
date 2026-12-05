// Maps a channel account to a Perch user. The first message from an unknown account creates the
// user; later ones refresh where that account is reached and when it was last seen.

import { sql } from "kysely";

import type { Db } from "@perch/db";

import { isChannelId } from "./constants.ts";
import type { ChannelAddress, Conversation, InboundEvent } from "./types.ts";

/** Resolves (or creates) the user behind an inbound event and returns the conversation to answer. */
export async function identify(db: Db, event: InboundEvent): Promise<Conversation> {
  const userId = await db.transaction().execute(async (tx) => {
    // Serialize first contact per account, so two quick messages never create two users.
    await sql`select pg_advisory_xact_lock(hashtextextended(${`${event.channel}:${event.externalUserId}`}, 0))`.execute(
      tx,
    );
    const known = await tx
      .updateTable("user_identities")
      .set({ last_seen_at: sql`now()`, reply_address: event.address })
      .where("channel", "=", event.channel)
      .where("external_id", "=", event.externalUserId)
      .returning("user_id")
      .executeTakeFirst();
    if (known) return known.user_id;
    const user = await tx.insertInto("users").defaultValues().returning("id").executeTakeFirstOrThrow();
    await tx
      .insertInto("user_identities")
      .values({
        channel: event.channel,
        external_id: event.externalUserId,
        user_id: user.id,
        reply_address: event.address,
      })
      .execute();
    return user.id;
  });
  return { userId, channel: event.channel, address: event.address };
}

/** Links a channel account to an existing user (tests, imports, and account linking). */
export async function linkIdentity(
  db: Db,
  userId: bigint,
  to: ChannelAddress & { externalUserId: string },
): Promise<void> {
  await db
    .insertInto("user_identities")
    .values({ channel: to.channel, external_id: to.externalUserId, user_id: userId, reply_address: to.address })
    .onConflict((oc) =>
      oc.columns(["channel", "external_id"]).doUpdateSet((eb) => ({
        user_id: eb.ref("excluded.user_id"),
        reply_address: eb.ref("excluded.reply_address"),
      })),
    )
    .execute();
}

/** Where the user was last seen, to send something they did not ask for in this conversation. */
export async function lastSeenConversation(db: Db, userId: bigint): Promise<Conversation | null> {
  const row = await db
    .selectFrom("user_identities")
    .select(["channel", "reply_address"])
    .where("user_id", "=", userId)
    .orderBy("last_seen_at", "desc")
    .limit(1)
    .executeTakeFirst();
  return row && isChannelId(row.channel) ? { userId, channel: row.channel, address: row.reply_address } : null;
}
