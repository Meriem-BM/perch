import { followUpTurn } from "@perch/agent";
import { lastSeenConversation } from "@perch/channels";

import { say } from "./respond.ts";
import type { BotDeps } from "./types.ts";

/** The agent's follow-up on events the user was just notified of, sent where they were last seen. */
export async function followUp(deps: BotDeps, userId: bigint, notes: readonly string[]): Promise<void> {
  const to = await lastSeenConversation(deps.db, userId);
  if (!to) return;
  const turn = await followUpTurn(
    {
      ...deps.agent,
      logger: deps.logger,
      sendCard: () => Promise.reject(new Error("a follow-up sends no cards")),
    },
    userId,
    notes,
  );
  if (turn) await say(deps, to, turn.reply);
}
