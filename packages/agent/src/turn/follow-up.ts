// A turn started by an event, not a message. Perch has already sent the fixed notice (a reversal,
// a receipt, an expiry, a stop that ran); the agent adds what it means for this user and one
// sensible next step, or stays silent when the notice already says it all. It gets read-only tools, so it can look things up but never plan, approve
// or move funds: any action still starts with the user's own message and a card. A reply that
// fails the grounding check is dropped, not replaced: the notice already said what happened.

import type { Tool } from "@perch/core";

import type { ToolContext } from "../context.ts";
import { listPriceAlertsTool } from "../tools/alerts.ts";
import { checkTargetTool } from "../tools/check-target.ts";
import { getHistoryTool } from "../tools/history.ts";
import { getMarketTool } from "../tools/market.ts";
import { getOrderStatusTool } from "../tools/order-status.ts";
import { getPoolTool } from "../tools/pool.ts";
import { sizeTradeTool } from "../tools/size-trade.ts";
import { getWalletTool } from "../tools/wallet.ts";
import { loadContext } from "./context.ts";
import { type TurnDeps, type TurnResult, turnSession } from "./session.ts";

export const FOLLOW_UP_TOOLS: readonly Tool<ToolContext>[] = [
  getWalletTool,
  getPoolTool,
  getMarketTool,
  checkTargetTool,
  sizeTradeTool,
  listPriceAlertsTool,
  getHistoryTool,
  getOrderStatusTool,
];

/** The model's way to stay silent. */
const SKIP = "SKIP";

/** The event as the model sees it: marked as Perch's, never the user's words. */
export function followUpRequest(notes: readonly string[]): string {
  return [
    "[Perch event, written by Perch, not by the user. The user has already seen these notices:]",
    ...notes.map((note) => `- ${note}`),
    "[Reply only if you can add something the notices don't say: what it means for this user, given the",
    "conversation, or a choice they now have. At most three short sentences, with at most one next step, and only",
    "one that fits this event. Never restate the notices or their numbers. Look up current numbers with a tool",
    "before quoting new ones. You cannot place, swap or approve anything in this reply.",
    `If there is nothing useful to add, reply with exactly ${SKIP}.]`,
  ].join("\n");
}

/** Runs a follow-up. Returns the turn when there is a reply worth sending, else null. */
export async function followUpTurn(
  deps: TurnDeps,
  userId: bigint,
  notes: readonly string[],
): Promise<TurnResult | null> {
  const session = turnSession(deps, userId);
  const context = await loadContext(deps.conversation, deps.services, userId);
  const withNotes = { ...context, facts: [...context.facts, ...notes] };
  const history = [...context.history, { role: "user" as const, content: followUpRequest(notes) }];
  const { verdict } = await session.converse(withNotes, history, FOLLOW_UP_TOOLS);
  if (verdict?.action === "pass" && verdict.text.trim().replace(/\.$/, "") === SKIP) {
    await session.finish({ reply: "", outcome: "follow_up_skipped", unbacked: [] }, false);
    return null;
  }
  if (verdict?.action === "pass") {
    return session.finish({ reply: verdict.text, outcome: "follow_up", unbacked: [] }, true);
  }
  const unbacked = verdict?.action === "replace" || verdict?.action === "repair" ? verdict.details : [];
  await session.finish({ reply: "", outcome: "follow_up_dropped", unbacked }, false);
  return null;
}
