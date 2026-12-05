// Turns Telegram updates into channel-neutral inbound events. Perch only talks in private chats,
// where the chat ID equals the user's ID; group messages are ignored.

import type { InboundEvent } from "@perch/channels/types";

import type { TelegramApi } from "./client.ts";
import type { TelegramUpdate } from "./types.ts";

export type TelegramIncoming = {
  event: InboundEvent;
  /** Telegram-side bookkeeping for a button press: stop the spinner, remove the used buttons. */
  acknowledge(api: TelegramApi): Promise<void>;
};

const noAck = () => Promise.resolve();

export function toIncoming(update: TelegramUpdate): TelegramIncoming | null {
  const { message, callback } = update;
  if (message && message.chatId === message.userId) {
    const event: InboundEvent = {
      kind: "message",
      channel: "telegram",
      address: String(message.chatId),
      externalUserId: String(message.userId),
      text: message.text,
    };
    return { event, acknowledge: noAck };
  }
  if (callback && callback.chatId === callback.userId) {
    const event: InboundEvent = {
      kind: "button",
      channel: "telegram",
      address: String(callback.chatId),
      externalUserId: String(callback.userId),
      data: callback.data,
    };
    return {
      event,
      async acknowledge(api) {
        await api.answerCallback(callback.id).catch(() => {});
        await api.removeButtons(callback.chatId, callback.messageId).catch(() => {});
      },
    };
  }
  return null;
}
