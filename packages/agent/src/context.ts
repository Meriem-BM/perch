import { ToolUserError } from "@perch/core";
import type { Order } from "@perch/services/orders";
import type { Swap } from "@perch/services/swaps";

import type { AgentServices } from "./services.ts";

/** A code-rendered confirmation card: an order plan, an order close, or a swap (market or stop). */
export type Card = { kind: "plan"; order: Order } | { kind: "close"; order: Order } | { kind: "swap"; swap: Swap };
export type CardKind = Card["kind"];
/** Sends a card with its buttons. Provided by the chat surface. */
export type SendCard = (card: Card, signal: AbortSignal) => Promise<void>;

/** At most one card per reply; remembers which one was sent, and the last one a plan prepared. */
export type CardChannel = {
  readonly delivered: CardKind | null;
  /** The card sent in this reply, with what it shows. */
  readonly sent: Card | null;
  send(card: Card, signal: AbortSignal): Promise<void>;
  /** A plan tool saved a proposal: its card, in case the model forgets to ask for it. */
  offer(card: Card): void;
  /** Sends the offered card when no card went out this reply. True if it sent one. */
  sendOffered(signal: AbortSignal): Promise<boolean>;
  /** A one-line note, written by code, sent with the card's reply (the price against Chainlink). */
  advise(note: string): void;
  readonly advice: string | null;
};

export function cardChannel(sendCard: SendCard): CardChannel {
  let sent: Card | null = null;
  let offered: Card | null = null;
  let advice: string | null = null;
  const send = async (card: Card, signal: AbortSignal) => {
    if (sent) throw new ToolUserError("A card was already sent in this reply.");
    signal.throwIfAborted();
    await sendCard(card, signal);
    sent = card;
  };
  return {
    get delivered() {
      return sent?.kind ?? null;
    },
    get sent() {
      return sent;
    },
    send,
    offer(card) {
      offered = card;
    },
    async sendOffered(signal) {
      if (sent || !offered) return false;
      await send(offered, signal);
      return true;
    },
    advise(note) {
      advice = note;
    },
    get advice() {
      return advice;
    },
  };
}

/** Everything a Perch tool can use during one run. */
export type ToolContext = {
  services: AgentServices;
  userId: bigint;
  /** Numbers the user wrote in recent messages: tools refuse amounts and prices outside this set. */
  userNumbers: ReadonlySet<string>;
  card: CardChannel;
};
