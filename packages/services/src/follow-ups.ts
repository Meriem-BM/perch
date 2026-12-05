// The agent's follow-up queue. Watchers call notifyAndFollowUp where a short fixed notice is not
// the whole story (a fill, a reversal, a receipt, a stop that ran); the current worker turns the
// pending notes into an agent reply that explains what happened and suggests the next step.

import { sql } from "kysely";

import { type Button, notifyUser } from "@perch/channels";
import type { Db } from "@perch/db";

/** Older notes are dropped unanswered: a follow-up that late would only confuse. */
export const FOLLOW_UP_MAX_AGE_MINUTES = 10;

/** Queues a note for the agent. Pass a transaction to commit it with the notice it explains. */
export async function queueFollowUp(db: Db, userId: bigint, note: string): Promise<void> {
  await db.insertInto("follow_ups").values({ user_id: userId, note }).execute();
}

/** Sends the fixed notice and queues it as a note for the agent, in one transaction. */
export async function notifyAndFollowUp(
  db: Db,
  userId: bigint,
  message: { text: string; buttons?: readonly Button[] },
): Promise<void> {
  await db.transaction().execute(async (tx) => {
    await notifyUser(tx, userId, message);
    await queueFollowUp(tx, userId, message.text);
  });
}

/** Claims every pending note, grouped by user, oldest first. Stale notes are marked handled and skipped. */
export async function takeFollowUps(db: Db): Promise<Map<bigint, string[]>> {
  const rows = await db
    .updateTable("follow_ups")
    .set({ handled_at: sql`now()` })
    .where("handled_at", "is", null)
    .returning([
      "user_id",
      "note",
      "id",
      sql<boolean>`created_at > now() - make_interval(mins => ${FOLLOW_UP_MAX_AGE_MINUTES})`.as("fresh"),
    ])
    .execute();
  const byUser = new Map<bigint, string[]>();
  for (const row of rows.sort((a, b) => Number(a.id - b.id))) {
    if (!row.fresh) continue;
    byUser.set(row.user_id, [...(byUser.get(row.user_id) ?? []), row.note]);
  }
  return byUser;
}
