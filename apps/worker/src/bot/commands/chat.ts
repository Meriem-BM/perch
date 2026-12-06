import { agentTurn } from "@perch/agent";
import { walletAddressOf } from "@perch/services/wallets";

import { sendCard } from "../cards.ts";
import { TEXT } from "../copy.ts";
import { say } from "../respond.ts";
import type { BotDeps, UserMessage } from "../types.ts";

/**
 * Free text goes to the agent. Cards it asks for are rendered and sent by code. A card is the
 * whole answer: it carries its own buttons and deadline, so the turn's line about it only goes
 * into the conversation history, not to the chat.
 */
export async function chatCommand(deps: BotDeps, message: UserMessage): Promise<void> {
  if (!(await walletAddressOf(deps.db, message.userId))) return say(deps, message, TEXT.needStart);
  const turn = await agentTurn(
    {
      ...deps.agent,
      logger: deps.logger,
      sendCard: (card, signal) => sendCard(deps, message, card, signal),
    },
    message.userId,
    message.text,
  );
  if (!turn.card) await say(deps, message, turn.reply);
}
