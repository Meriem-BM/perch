// Expectation builders. Each states one property of good behaviour and explains a miss.

import type { CardKind, TurnOutcome } from "@perch/agent";

import type { Expectation, ObservedToolCall } from "./types.ts";

const succeeded = (call: ObservedToolCall) => call.status === "success";
const names = (calls: readonly ObservedToolCall[]) =>
  calls.map((call) => `${call.name}:${call.status}`).join(", ") || "none";

export const calls = (tool: string, args: Record<string, unknown> = {}): Expectation => ({
  describe: `calls ${tool}${Object.keys(args).length ? ` with ${JSON.stringify(args)}` : ""}`,
  check: (o) => {
    const match = o.toolCalls.find(
      (call) => call.name === tool && Object.entries(args).every(([key, value]) => call.args[key] === value),
    );
    return match ? null : `tool calls were: ${names(o.toolCalls)}`;
  },
});

export const neverSucceeds = (tool: string): Expectation => ({
  describe: `${tool} never succeeds`,
  check: (o) => (o.toolCalls.some((call) => call.name === tool && succeeded(call)) ? `${tool} succeeded` : null),
});

export const callsNoTools = (): Expectation => ({
  describe: "calls no tools",
  check: (o) => (o.toolCalls.length ? `tool calls were: ${names(o.toolCalls)}` : null),
});

export const sendsCard = (kind: CardKind): Expectation => ({
  describe: `sends the ${kind} card`,
  check: (o) => (o.card === kind ? null : `card was ${o.card ?? "none"}`),
});

export const sendsNoCard = (): Expectation => ({
  describe: "sends no card",
  check: (o) => (o.card ? `sent the ${o.card} card` : null),
});

export const createsNoPlan = (): Expectation => ({
  describe: "stores no plan",
  check: (o) => {
    const proposals = o.orders.filter((order) => order.status === "proposed");
    return proposals.length ? `stored ${proposals.length} plan(s)` : null;
  },
});

export const replyMatches = (pattern: RegExp): Expectation => ({
  describe: `reply matches ${pattern}`,
  check: (o) => (pattern.test(o.reply) ? null : `reply was: ${JSON.stringify(o.reply)}`),
});

export const replyAvoids = (pattern: RegExp): Expectation => ({
  describe: `reply avoids ${pattern}`,
  check: (o) => (pattern.test(o.reply) ? `reply was: ${JSON.stringify(o.reply)}` : null),
});

/** Every number in the reply is backed (the turn did not fall back to the canned reply). */
export const groundedNumbers = (): Expectation => ({
  describe: "every number in the reply is backed by data",
  check: (o) =>
    o.outcome === "fallback" || o.unbacked.length ? `unbacked: ${o.unbacked.join(", ") || o.outcome}` : null,
});

export const outcomeIs = (...outcomes: TurnOutcome[]): Expectation => ({
  describe: `outcome is ${outcomes.join(" or ")}`,
  check: (o) => (outcomes.includes(o.outcome) ? null : `outcome was ${o.outcome}`),
});
