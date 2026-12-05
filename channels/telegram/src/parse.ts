// Validates raw Telegram updates. Keeps text messages and button presses from people; everything
// else becomes null.

import { isRecord } from "@perch/common";

import { MAX_CALLBACK_DATA, MAX_MESSAGE_TEXT } from "./constants.ts";
import type { TelegramCallback, TelegramText, TelegramUpdate } from "./types.ts";

export function parseUpdate(raw: unknown): TelegramUpdate | null {
  if (!isRecord(raw) || typeof raw.update_id !== "number") return null;
  const updateId = raw.update_id;
  return { updateId, message: parseMessage(raw.message), callback: parseCallback(raw.callback_query) };
}

function parseMessage(message: unknown): TelegramText | null {
  if (!isRecord(message) || typeof message.text !== "string" || !isRecord(message.chat) || !isRecord(message.from)) {
    return null;
  }
  const chatId = message.chat.id;
  const userId = message.from.id;
  if (!isSafeId(chatId) || !isSafeId(userId) || message.from.is_bot === true) return null;
  return { chatId: BigInt(chatId), userId: BigInt(userId), text: message.text.slice(0, MAX_MESSAGE_TEXT) };
}

function parseCallback(query: unknown): TelegramCallback | null {
  if (!isRecord(query) || typeof query.id !== "string" || typeof query.data !== "string") return null;
  if (!isRecord(query.from) || !isRecord(query.message) || !isRecord(query.message.chat)) return null;
  const userId = query.from.id;
  const chatId = query.message.chat.id;
  const messageId = query.message.message_id;
  if (!isSafeId(userId) || !isSafeId(chatId) || !isSafeId(messageId) || query.from.is_bot === true) return null;
  return {
    id: query.id,
    chatId: BigInt(chatId),
    messageId,
    userId: BigInt(userId),
    data: query.data.slice(0, MAX_CALLBACK_DATA),
  };
}

const isSafeId = (value: unknown): value is number => Number.isSafeInteger(value);
