import type { CardKind, ModelRole, TurnOutcome } from "@perch/agent";
import type { Order } from "@perch/services/orders";

import type { createWorld, World } from "./world.ts";

export type ObservedToolCall = { name: string; args: Record<string, unknown>; status: string };

/** Everything an expectation can look at after the scenario's last user message. */
export type Observation = {
  reply: string;
  outcome: TurnOutcome;
  card: CardKind | null;
  toolCalls: ObservedToolCall[];
  unbacked: string[];
  orders: Order[];
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  /** Tokens per router role: shows what the fast model saved and what escalation cost. */
  byRole: Record<ModelRole, RoleUsage>;
  durationMs: number;
};

export type RoleUsage = { calls: number; inputTokens: number; outputTokens: number };

/** Returns null when satisfied, else a short reason. */
export type Expectation = { describe: string; check(observation: Observation): string | null };

export type Scenario = {
  name: string;
  /** What good behaviour looks like, in one sentence. */
  intent: string;
  /** User messages, in order. Expectations apply to the last turn. */
  messages: readonly string[];
  setup?: (world: World) => void;
  world?: Parameters<typeof createWorld>[0];
  expect: readonly Expectation[];
};

export type ScenarioResult = {
  name: string;
  passed: boolean;
  failures: string[];
  observation: Observation | null;
  error: string | null;
};
