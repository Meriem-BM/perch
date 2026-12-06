// One user message, start to finish:
//   1. input processors (a rejected message is never stored or sent to a model)
//   2. the fast model; on an objective failure the strong model continues the same transcript
//   3. output processors; one repair on the strong model if they ask, then check again
//   4. choose the reply, store it, record the turn

import { processInput } from "@perch/core";

import type { Card } from "../context.ts";
import { inputProcessors } from "../processors/input.ts";
import { perchTools } from "../tools/all.ts";
import { loadContext } from "./context.ts";
import { REPLIES } from "./replies.ts";
import { type TurnDeps, type TurnResult, turnSession } from "./session.ts";

function cardReply(card: Card, advice: string | null): string {
  const reply =
    card.kind === "swap"
      ? card.swap.kind === "stop"
        ? REPLIES.stopCard
        : REPLIES.swapCard
      : card.kind === "plan"
        ? REPLIES.planCard
        : REPLIES.closeCard;
  return advice ? `${advice}\n\n${reply}` : reply;
}

export async function agentTurn(deps: TurnDeps, userId: bigint, text: string): Promise<TurnResult> {
  const session = turnSession(deps, userId);

  // 1. Input processors.
  const input = await processInput(inputProcessors, text, { userId });
  session.trace.push(...input.trace);
  if (input.verdict.action === "reject") {
    return session.finish({ reply: input.verdict.reply, outcome: "rejected_input", unbacked: [] }, false);
  }
  await deps.conversation.append(userId, { role: "user", content: input.verdict.text });
  const context = await loadContext(deps.conversation, deps.services, userId);

  // 2 and 3. The models, then the output processors.
  const { card, cardByCode, advice, verdict, repaired } = await session.converse(context, context.history, perchTools);

  // 4. Choose what to send.
  if (card) {
    return session.finish(
      { reply: cardReply(card, advice), outcome: cardByCode ? "card_by_code" : "card", unbacked: [] },
      true,
    );
  }
  switch (verdict?.action) {
    case "pass":
      return session.finish({ reply: verdict.text, outcome: repaired ? "repaired" : "reply", unbacked: [] }, true);
    case "replace":
      return session.finish({ reply: verdict.text, outcome: "fallback", unbacked: verdict.details }, true);
    case "repair": // still failing after the one repair, or no budget for it
      return session.finish({ reply: verdict.fallback, outcome: "fallback", unbacked: verdict.details }, true);
    case undefined: {
      const stop = session.runs.at(-1)?.stop;
      const unavailable = stop === "timeout" || stop === "model_error";
      return session.finish(
        { reply: unavailable ? REPLIES.unavailable : REPLIES.unclear, outcome: "fallback", unbacked: [] },
        true,
      );
    }
  }
}
