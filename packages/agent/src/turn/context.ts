// What the model sees for a turn: recent conversation, facts about the user's order, and the
// system prompt built from them. Also the user's own words, which may ground numbers in a reply.

import { DEFAULT_ORDER_HOURS } from "@perch/common";
import type { ModelMessage } from "@perch/core";

import type { ConversationStore } from "../conversation.ts";
import { systemPrompt } from "../prompt/system-prompt.ts";
import type { AgentServices } from "../services.ts";
import { HISTORY_LIMIT } from "./constants.ts";

export type TurnContext = {
  history: ModelMessage[];
  /** Everything the user said in the recent history, joined. */
  userText: string;
  facts: string[];
  system: string;
};

export async function loadContext(
  conversation: ConversationStore,
  services: AgentServices,
  userId: bigint,
): Promise<TurnContext> {
  const [recent, order] = await Promise.all([
    conversation.recent(userId, HISTORY_LIMIT),
    services.currentOrder(userId),
  ]);
  const facts = [
    order
      ? `The user's current order is #${order.id} with status ${order.status}. Use get_order_status for details.`
      : "The user has no order yet.",
    `Orders stay open ${DEFAULT_ORDER_HOURS} hours unless the user asks otherwise.`,
  ];
  return {
    history: mergeRoles(recent),
    userText: recent
      .filter((message) => message.role === "user")
      .map((message) => message.content)
      .join("\n"),
    facts,
    system: systemPrompt(facts),
  };
}

/**
 * Joins consecutive messages from the same side (a follow-up after a reply, a reply that was
 * never stored), so the model always sees user and assistant taking turns.
 */
function mergeRoles(messages: readonly { role: "user" | "assistant"; content: string }[]): ModelMessage[] {
  const merged: { role: "user" | "assistant"; content: string }[] = [];
  for (const { role, content } of messages) {
    const last = merged.at(-1);
    if (last?.role === role) last.content = `${last.content}\n\n${content}`;
    else merged.push({ role, content });
  }
  return merged;
}
