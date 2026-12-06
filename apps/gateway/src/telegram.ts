// Telegram ingress: long-polls the Bot API and hands each update, as a channel-neutral event, to
// the gateway. Button presses are acknowledged on Telegram first (spinner off, buttons removed).

import { type TelegramApi, toIncoming } from "@perch/channel-telegram";
import { errorMessage, type Logger, sleep } from "@perch/common";

import type { InboundHandler } from "./types.ts";

const POLL_TIMEOUT_SEC = 25;
const POLL_RETRY_MS = 3_000;

export async function runTelegramIngress(
  api: TelegramApi,
  onEvent: InboundHandler,
  logger: Logger,
  signal: AbortSignal,
): Promise<void> {
  let offset = 0;
  while (!signal.aborted) {
    let batch;
    try {
      batch = await api.getUpdates(offset, POLL_TIMEOUT_SEC);
    } catch (error) {
      logger.warn("telegram poll failed", { error: errorMessage(error) });
      await sleep(POLL_RETRY_MS, signal).catch(() => {});
      continue;
    }
    offset = batch.nextOffset;
    for (const update of batch.updates) {
      const incoming = toIncoming(update);
      if (!incoming) continue;
      await incoming.acknowledge(api);
      await onEvent(incoming.event);
    }
  }
}
