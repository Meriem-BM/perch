// Follow-up runs. Both continue the transcript so far on the strong model, within what is left
// of the turn's budget:
// - escalation: the fast model failed an objective check (error, exhausted budget, no reply);
// - self-repair: a reply has numbers no tool result or user message backs. The model gets one
//   short run to fix it (re-read with a tool, or drop the number); if it still is not backed,
//   the turn falls back.

import { type Limits, type ModelMessage, remainingLimits, settledMessages, type Spent } from "@perch/core";

import { MIN_EXTRA_RUN_MS, REPAIR_TURNS } from "./constants.ts";

export type FollowUp = { history: ModelMessage[]; limits: Limits };

export function repairInstruction(unbacked: readonly string[]): string {
  return (
    `Your last reply contains numbers that no tool result in this conversation backs: ${unbacked.join(", ")}. ` +
    "Rewrite the reply. Use only numbers from tool results or the user's own words; call a tool first if you need a current value. " +
    "If you cannot back a number, leave it out."
  );
}

/** A repair run, or null if there is not enough budget left. */
export function repairPlan(
  limits: Limits,
  spent: Spent,
  transcript: readonly ModelMessage[],
  instruction: string,
): FollowUp | null {
  return followUp(limits, spent, REPAIR_TURNS, [
    ...settledMessages(transcript),
    { role: "system", content: instruction },
  ]);
}

/** The strong model picks up where the fast model stopped, or null if there is not enough budget left. */
export function escalationPlan(limits: Limits, spent: Spent, transcript: readonly ModelMessage[]): FollowUp | null {
  return followUp(limits, spent, limits.turns, settledMessages(transcript));
}

function followUp(limits: Limits, spent: Spent, turns: number, history: ModelMessage[]): FollowUp | null {
  const left = remainingLimits(limits, spent);
  if (left.ms < MIN_EXTRA_RUN_MS) return null;
  return { history, limits: { turns, toolCalls: left.toolCalls, ms: left.ms } };
}
