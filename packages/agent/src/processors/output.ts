// Output processors: run on every model-written reply before it is sent.

import { type OutputProcessor, unsupportedNumbers } from "@perch/core";

import { repairInstruction } from "../turn/repair.ts";
import { REPLIES } from "../turn/replies.ts";
import { hex64In } from "./secrets.ts";

/** What a reply may be checked against: the user's words, the facts, and successful tool results. */
export type OutputContext = { sources: readonly string[] };

/** Every number in the reply must come from the sources. Otherwise: repair once, then a fixed reply. */
export const groundedNumbers: OutputProcessor<OutputContext> = {
  name: "grounded_numbers",
  process(text, ctx) {
    const unbacked = unsupportedNumbers(text, ctx.sources);
    if (unbacked.length === 0) return { action: "pass", text };
    return {
      action: "repair",
      instruction: repairInstruction(unbacked),
      fallback: REPLIES.unbackedNumbers,
      reason: "unbacked numbers",
      details: unbacked,
    };
  },
};

/** A key-shaped string the sources do not contain never leaves Perch. */
export const secretLeak: OutputProcessor<OutputContext> = {
  name: "secret_leak",
  process(text, ctx) {
    const known = new Set(ctx.sources.flatMap(hex64In));
    const unknown = hex64In(text).filter((value) => !known.has(value));
    return unknown.length === 0
      ? { action: "pass", text }
      : { action: "replace", text: REPLIES.withheld, reason: "unknown 64-hex value", details: [] };
  },
};

/** Asking the user to approve or confirm something that would need a card. */
const APPROVE_TALK = /\btap\s+(?:approve|confirm)\b|\bapprove\s+button\b/i;

/**
 * Reviews only replies sent without a card, so a reply that tells the user to tap Approve points
 * at nothing: usually the model copied an earlier card turn instead of planning this request.
 * One repair to plan it properly, then a fixed reply.
 */
export const approveWithoutCard: OutputProcessor<OutputContext> = {
  name: "approve_without_card",
  process(text) {
    if (!APPROVE_TALK.test(text)) return { action: "pass", text };
    return {
      action: "repair",
      instruction:
        "Your reply tells the user to tap Approve, but no card was shown in this reply. If the user asked for a trade, " +
        "call the matching plan tool now with their numbers, then request_approval or request_swap_approval. " +
        "Otherwise, rewrite the reply without mentioning Approve.",
      fallback: REPLIES.noCard,
      reason: "approve without a card",
      details: [],
    };
  },
};

/** In order: the hard block first, then the checks that may ask for a repair. */
export const outputProcessors: readonly OutputProcessor<OutputContext>[] = [
  secretLeak,
  approveWithoutCard,
  groundedNumbers,
];
