import { createLinkCode, redeemLinkCode } from "@perch/channels";
import { LINK_CODE_TTL_MINUTES } from "@perch/common";
import type { Db } from "@perch/db";

import { say } from "../respond.ts";
import type { BotDeps, UserMessage } from "../types.ts";

export const LINK_TEXT = {
  code: (code: string) =>
    `Your link code is ${code}. From the other chat account, send:\n/link ${code}\nIt works once, for ${LINK_CODE_TTL_MINUTES} minutes.`,
  linked: "Linked. This account now uses the same Perch wallet and orders as the account that made the code.",
  alreadyLinked: "This account is already linked to that one.",
  invalid: "That code is wrong or has expired. Send /link on your main account for a new one.",
  inUse: "This account already has its own wallet or orders, so it can't be linked. Link a fresh account instead.",
} as const;

/** `/link` makes a code; `/link CODE` from another account joins that account to the code's user. */
export async function linkCommand(deps: BotDeps, message: UserMessage, code: string | undefined): Promise<void> {
  if (!code) return say(deps, message, LINK_TEXT.code(await createLinkCode(deps.db, message.userId)));
  const result = await redeemLinkCode(
    deps.db,
    code,
    { channel: message.channel, externalUserId: message.externalUserId, currentUserId: message.userId },
    hasOwnData,
  );
  deps.logger.info("link attempt", { user: message.userId, channel: message.channel, result: result.status });
  switch (result.status) {
    case "linked":
      return say(deps, { ...message, userId: result.userId }, LINK_TEXT.linked);
    case "already_linked":
      return say(deps, message, LINK_TEXT.alreadyLinked);
    case "invalid_code":
      return say(deps, message, LINK_TEXT.invalid);
    case "account_in_use":
      return say(deps, message, LINK_TEXT.inUse);
  }
}

/** A user with a wallet or any order would be orphaned by linking its only account away. */
async function hasOwnData(tx: Db, userId: bigint): Promise<boolean> {
  const wallet = await tx
    .selectFrom("users")
    .select("id")
    .where("id", "=", userId)
    .where("address", "is not", null)
    .executeTakeFirst();
  if (wallet) return true;
  const order = await tx.selectFrom("orders").select("id").where("user_id", "=", userId).limit(1).executeTakeFirst();
  return order !== undefined;
}
