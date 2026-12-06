import type { Worker } from "@perch/services/workers";

/** The A2A agent card served at /.well-known/agent-card.json (what agent-endpoint[a2a] points to). */
export function agentCard(worker: Worker) {
  return {
    name: "Perch",
    description:
      "Places Uniswap v3 limit orders (range orders) on Sepolia and watches them until they fill. Users talk to it in chat (Telegram today).",
    url: worker.url,
    version: "0.4.0",
    capabilities: { streaming: false },
    defaultInputModes: ["text/plain"],
    defaultOutputModes: ["text/plain"],
    skills: [
      {
        id: "range-limit-order",
        name: "Limit orders on Uniswap v3",
        description: "Plan, place, watch, and close a range order on the USDC/LINK test pool.",
      },
    ],
    worker: worker.name,
  };
}
