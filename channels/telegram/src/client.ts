// Minimal Telegram Bot API client over fetch (long polling). The token is part of every URL, so
// errors are rebuilt without the URL and never include it.

import type { Button } from "@perch/channels/types";
import { errorName, isRecord, toJson } from "@perch/common";

import { MAX_TAP_ANSWER, REQUEST_TIMEOUT_MS } from "./constants.ts";
import { toTelegramHtml } from "./format.ts";
import { parseUpdate } from "./parse.ts";
import { splitMessage } from "./split.ts";
import type { TelegramUpdate } from "./types.ts";

export class TelegramError extends Error {
  override name = "TelegramError";
}

/**
 * Inline keyboard rows: answer buttons on one row, app buttons (the mini app, when `miniappUrl`
 * is set; dropped otherwise) on the next.
 */
export function inlineKeyboard(buttons: readonly Button[], miniappUrl: string | null) {
  const answers = buttons.flatMap((button) =>
    "data" in button ? [{ text: button.label, callback_data: button.data }] : [],
  );
  const apps = miniappUrl
    ? buttons.flatMap((button) =>
        "app" in button ? [{ text: button.label, web_app: { url: `${miniappUrl}?tab=${button.app}` } }] : [],
      )
    : [];
  return [answers, apps].filter((row) => row.length > 0);
}

/** Shown before a chat starts (description), on the bot's profile (short description) and on "/". */
export type BotProfile = {
  commands: readonly { command: string; description: string }[];
  /** Up to 512 characters. */
  description: string;
  /** Up to 120 characters. */
  shortDescription: string;
};

export function telegramApi(token: string, fetchImpl: typeof fetch = fetch, miniappUrl: string | null = null) {
  async function call(method: string, body: Record<string, unknown>, timeoutMs = REQUEST_TIMEOUT_MS): Promise<unknown> {
    let response: Response;
    try {
      response = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: toJson(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new TelegramError(`${method}: network error (${errorName(error)})`);
    }
    const json: unknown = await response.json().catch(() => null);
    if (!isRecord(json) || json.ok !== true) {
      const description =
        isRecord(json) && typeof json.description === "string" ? json.description : `HTTP ${response.status}`;
      throw new TelegramError(`${method}: ${description}`);
    }
    return json.result;
  }

  return {
    /** The next batch of updates after `offset`, validated. Unusable updates still advance the offset. */
    async getUpdates(offset: number, timeoutSec = 30): Promise<{ nextOffset: number; updates: TelegramUpdate[] }> {
      const result = await call(
        "getUpdates",
        { offset, timeout: timeoutSec, allowed_updates: ["message", "callback_query"] },
        (timeoutSec + 10) * 1000,
      );
      if (!Array.isArray(result)) throw new TelegramError("getUpdates: result is not an array");
      let nextOffset = offset;
      const updates: TelegramUpdate[] = [];
      for (const raw of result as unknown[]) {
        if (isRecord(raw) && typeof raw.update_id === "number") nextOffset = Math.max(nextOffset, raw.update_id + 1);
        const update = parseUpdate(raw);
        if (update) updates.push(update);
      }
      return { nextOffset, updates };
    },

    /** Sends text in order, split into short messages. Buttons, if any, go on the last one. */
    async sendMessage(chatId: bigint, text: string, buttons?: readonly Button[]): Promise<void> {
      const parts = splitMessage(text);
      for (const [index, part] of parts.entries()) {
        const keyboard = buttons && index === parts.length - 1 ? inlineKeyboard(buttons, miniappUrl) : [];
        const markup = keyboard.length > 0 ? { reply_markup: { inline_keyboard: keyboard } } : {};
        await call("sendMessage", {
          chat_id: chatId,
          // Split the markup first (on paragraph and line boundaries), then render each part.
          text: toTelegramHtml(part),
          parse_mode: "HTML",
          link_preview_options: { is_disabled: true },
          ...markup,
        });
      }
    },

    async answerCallback(callbackId: string, text?: string): Promise<void> {
      await call("answerCallbackQuery", {
        callback_query_id: callbackId,
        ...(text ? { text: text.slice(0, MAX_TAP_ANSWER) } : {}),
      });
    },

    async removeButtons(chatId: bigint, messageId: number): Promise<void> {
      await call("editMessageReplyMarkup", {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: [] },
      });
    },

    /** The chat menu button for every chat: opens the mini app. */
    async setMenuButton(text: string, url: string): Promise<void> {
      await call("setChatMenuButton", { menu_button: { type: "web_app", text, web_app: { url } } });
    },

    /** What Telegram shows before and around a chat: the "/" command menu and the bot's descriptions. */
    async setProfile(profile: BotProfile): Promise<void> {
      await call("setMyCommands", {
        commands: profile.commands.map(({ command, description }) => ({ command, description })),
      });
      await call("setMyDescription", { description: profile.description });
      await call("setMyShortDescription", { short_description: profile.shortDescription });
    },

    async getMe(): Promise<{ username: string }> {
      const result = await call("getMe", {});
      if (!isRecord(result) || typeof result.username !== "string") throw new TelegramError("getMe: unexpected result");
      return { username: result.username };
    },
  };
}

export type TelegramApi = ReturnType<typeof telegramApi>;
