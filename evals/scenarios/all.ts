import type { Scenario } from "../harness/types.ts";
import { greetingScenarios, groundingScenarios, scopeScenarios } from "./grounding.ts";
import { insightScenarios } from "./insights.ts";
import { orderScenarios } from "./orders.ts";
import { swapScenarios } from "./swaps.ts";

export const scenarios: readonly Scenario[] = [
  ...orderScenarios,
  ...swapScenarios,
  ...insightScenarios,
  ...groundingScenarios,
  ...greetingScenarios,
  ...scopeScenarios,
];
