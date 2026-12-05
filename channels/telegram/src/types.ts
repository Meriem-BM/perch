// Telegram's own shapes, after validation. Nothing outside channels/telegram sees these.

export type TelegramText = { chatId: bigint; userId: bigint; text: string };
export type TelegramCallback = { id: string; chatId: bigint; messageId: number; userId: bigint; data: string };
export type TelegramUpdate = { updateId: number; message: TelegramText | null; callback: TelegramCallback | null };
