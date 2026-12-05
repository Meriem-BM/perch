import type { CHANNEL_IDS } from "./constants.ts";

export type ChannelId = (typeof CHANNEL_IDS)[number];

/** Where a conversation happens: a channel and that channel's address (chat ID, email, phone). */
export type ChannelAddress = { channel: ChannelId; address: string };

/** A page of the app view: Telegram opens it in the mini app; channels without one drop the button. */
export type AppPage = "position" | "wallet" | "market";

/**
 * A choice offered with a message. `data` comes back as a button press (Telegram: an inline
 * button); `app` opens a page of the app view instead.
 */
export type Button = { label: string; data: string } | { label: string; app: AppPage };

export type OutboundMessage = { text: string; buttons?: readonly Button[] };

/** One delivery adapter. Ingress (polling, webhooks) is adapter-specific and produces InboundEvents. */
export interface Channel {
  readonly id: ChannelId;
  send(address: string, message: OutboundMessage): Promise<void>;
}

type InboundBase = ChannelAddress & {
  /** The sender's ID on that channel. */
  externalUserId: string;
};

/** Something a person did on a channel, in channel-neutral form. JSON-safe (gateway to worker). */
export type InboundEvent =
  (InboundBase & { kind: "message"; text: string }) | (InboundBase & { kind: "button"; data: string });

/** A conversation with a known Perch user: who, and where to answer. */
export type Conversation = ChannelAddress & { userId: bigint };
