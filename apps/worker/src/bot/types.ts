import type { Address } from "viem";

import type { TurnDeps } from "@perch/agent";
import type { Conversation, OutboundMessage } from "@perch/channels";
import type { FaucetConfig } from "@perch/config";
import type { OrderDeps } from "@perch/services/orders";

import type { Cooldown } from "../limits.ts";

/** A text message from a known user, on any channel, sent from the account `externalUserId`. */
export type UserMessage = Conversation & { text: string; externalUserId: string };

/** A button press from a known user, on any channel. `data` is the button's payload. */
export type ButtonPress = Conversation & { data: string };

/** Answers in a conversation. The worker queues into the outbox; tests record. */
export type Reply = (to: Conversation, message: OutboundMessage) => Promise<void>;

/** The agent pieces a chat turn needs (the card sender is supplied per message). */
export type AgentDeps = Pick<TurnDeps, "models" | "services" | "conversation" | "recorder">;

export type BotDeps = OrderDeps & {
  reply: Reply;
  agent: AgentDeps;
  faucet: FaucetConfig;
  /** Operator wallet for /testprice. Null disables the command. */
  operator: Address | null;
  /** Gap between one user's /testprice moves: each spends operator gas and a signature. */
  testPriceCooldown: Cooldown;
  /** The ENS name whose agent-endpoint record names the current worker (/status). */
  ensName: string;
};
