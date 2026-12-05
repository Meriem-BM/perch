import type { Channel, OutboundMessage } from "@perch/channels/types";

import type { TelegramApi } from "./client.ts";

/** Telegram as a delivery channel. Addresses are chat IDs. */
export function telegramChannel(api: TelegramApi): Channel {
  return {
    id: "telegram",
    async send(address: string, message: OutboundMessage) {
      if (!/^-?\d{1,20}$/.test(address)) throw new Error("telegram address is not a chat ID");
      await api.sendMessage(BigInt(address), message.text, message.buttons);
    },
  };
}
